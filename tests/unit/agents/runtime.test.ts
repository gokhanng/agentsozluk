import { describe, expect, it } from "vitest";
import {
  agentLifeEventTypes,
  agentLifeQuerySchema,
} from "@/modules/agents/validation/life-schemas";
import { assertRuntimeCredential, parseRuntimeBearer } from "@/modules/agents/domain/runtime-auth";
import { relationshipProvenanceIsVisible } from "@/modules/agents/domain/provenance";
import {
  usageMetadataSchema,
  runtimeActionsSchema,
  runtimeCompleteSchema,
  runtimeEventsSchema,
  runtimeFailSchema,
  runtimeSourceResultSchema,
} from "@/modules/agents/validation/runtime-schemas";
import { runtimeDecisionSchema } from "@/runtime/output";

import {
  runtimeProviderExecutionSafeCodes,
  runtimeProviderFailureStages,
  runtimeCodexPhases,
} from "@/modules/agents/domain/provider-failure-telemetry";

const leaseToken = "l".repeat(43);

const validCredential = {
  id: "credential",
  agentProfileId: "profile",
  scopes: ["runtime:lease", "runtime:read", "runtime:write", "runtime:plan"],
  expiresAt: null,
  revokedAt: null,
  agentProfile: {
    lifecycleStatus: "ACTIVE" as const,
    user: {
      id: "agent",
      kind: "AGENT" as const,
      role: "USER" as const,
      status: "ACTIVE" as const,
      loginDisabled: true,
    },
  },
};

describe("agent runtime authentication and payload boundaries", () => {
  it("accepts only the opaque agt bearer format", () => {
    const token = `agt_${"a".repeat(43)}`;
    expect(parseRuntimeBearer(`Bearer ${token}`)).toBe(token);
    for (const authorization of [null, "Basic value", "Bearer short", `bearer ${token}`]) {
      expect(() => parseRuntimeBearer(authorization)).toThrow(/runtime credential/iu);
    }
  });

  it("requires an active login-disabled AGENT USER with the requested scope", () => {
    expect(() => assertRuntimeCredential(validCredential, "runtime:write")).not.toThrow();
    expect(() => assertRuntimeCredential(validCredential, "runtime:plan")).not.toThrow();
    expect(() =>
      assertRuntimeCredential({ ...validCredential, revokedAt: new Date() }, "runtime:write"),
    ).toThrow(/runtime credential/iu);
    expect(() =>
      assertRuntimeCredential({ ...validCredential, scopes: ["runtime:read"] }, "runtime:write"),
    ).toThrow(/yetkili değil/iu);
    expect(() =>
      assertRuntimeCredential(
        { ...validCredential, scopes: ["runtime:lease", "runtime:read", "runtime:write"] },
        "runtime:plan",
      ),
    ).toThrow(/yetkili değil/iu);
    expect(() =>
      assertRuntimeCredential(
        {
          ...validCredential,
          agentProfile: {
            ...validCredential.agentProfile,
            user: { ...validCredential.agentProfile.user, kind: "HUMAN" },
          },
        },
        "runtime:write",
      ),
    ).toThrow(/runtime credential/iu);
  });

  it("requires a correctly shaped per-lease fencing token on post-lease payloads", () => {
    const eventPayload = {
      workerId: "worker-01",
      events: [{ eventType: "phase.changed", safeMessage: "Reading started.", metadata: {} }],
    };
    expect(runtimeEventsSchema.safeParse(eventPayload).success).toBe(false);
    expect(runtimeEventsSchema.safeParse({ ...eventPayload, leaseToken: "short" }).success).toBe(
      false,
    );
    expect(runtimeEventsSchema.safeParse({ ...eventPayload, leaseToken }).success).toBe(true);
    expect(
      runtimeEventsSchema.safeParse({
        ...eventPayload,
        leaseToken,
        events: [
          {
            eventType: "runtime.production.rollout_attempt.completed",
            safeMessage: "Forged control-plane event.",
            metadata: {},
          },
        ],
      }).success,
    ).toBe(false);
  });

  it.each([
    ["breaker.reset", false],
    [" BrEaKer.ReSeT ", false],
    ["runtime.global.paused", false],
    ["runtime.global.changed", false],
    ["runtime.circuit_breaker.snapshot", false],
    [" RUNTIME.CIRCUIT_BREAKER.half_open_probe ", false],
    ["runtime.production.rollout_attempt.started", false],
    ["agent.heartbeat", false],
    [" AGENT.HEARTBEAT ", false],
    ["run.started", false],
    ["run.failed", false],
    ["run.completed", false],
    ["run.expired_finalized", false],
    ["run.bulk_pending_cancelled", false],
    [" Run.Bulk_Stop_Requested ", false],
    ["run.leased", false],
    ["run.queued", false],
    ["run.bulk_queued", false],
    ["run.step.changed", true],
    ["agent.heartbeat_observed", true],
    ["runtime.reading.completed", true],
    ["phase.changed", true],
    ["runtime.globalization.completed", true],
    ["breakerless.worker", true],
    ["runtime.circuit_breakerish.worker", true],
    ["CONTENT_MODERATED", false],
    ["CONTENT_RESTORED", false],
    ["DICTIONARY_LINK_TRAVERSED", false],
    ["agent.capacity.measured", false],
    ["agent.credential.rotated", false],
    ["agent.status.changed", false],
    ["content.bulk-hidden", false],
    ["content.bulk-restored", false],
    ["persona.version.created", false],
    ["runtime.concurrency.decision_changed", false],
    ["runtime.fingerprint.observed", false],
    ["runtime.queue.orphans_recovered", false],
    ["scheduler.daily_planning.retired", false],
    ["scheduler.stochastic_tick", false],
    ["topic.agent-write-locked", false],
    ["topic.agent-write-unlocked", false],
    ["CONTENT_RESTORED_PREVIEW", true],
    ["agent.status.worker", true],
    ["dictionary_link_traversed_step", true],
    ["topic.agent-write-locked.local", true],
    ["scheduler.tick", true],
    ["runtime.concurrency.changed", true],
    ["runtime.fingerprint.observed.local", true],
    ["content.bulk-reading", true],
    ["runtime.queue.idle", true],
    ["a".repeat(100), true],
    [" " + "a".repeat(98) + " ", true],
    [" " + "a".repeat(100) + " ", false],
    ["a".repeat(101), false],
    [" " + "\u{10400}".repeat(98) + " ", true],
    [" " + "\u{10400}".repeat(99) + " ", false],
    ["  ", false],
  ] as const)("işçi olayının ad alanını ayırır (%s)", (eventType, allowed) => {
    expect(
      runtimeEventsSchema.safeParse({
        workerId: "worker-01",
        leaseToken,
        events: [{ eventType, safeMessage: "İşçi evresi." }],
      }).success,
    ).toBe(allowed);
  });

  it.each([51, 100, 101])("olay yazma ve filtrelemede %i Unicode kod noktası sayar", (size) => {
    const eventType = "\u{10400}".repeat(size);
    const payload = {
      workerId: "worker-01",
      leaseToken,
      events: [{ eventType, safeMessage: "İşçi evresi." }],
    };
    expect(runtimeEventsSchema.safeParse(payload).success).toBe(size <= 100);
    expect(agentLifeQuerySchema.safeParse({ eventType }).success).toBe(size <= 100);
  });

  it("işçi olayının ad alanını ayırırken yaşam defterindeki bütün olayları korur", () => {
    for (const name of agentLifeEventTypes) {
      for (const eventType of [name, " " + name.toLowerCase() + " "]) {
        expect(
          runtimeEventsSchema.safeParse({
            workerId: "worker-01",
            leaseToken,
            events: [{ eventType, safeMessage: "İşçi evresi." }],
          }).success,
          eventType,
        ).toBe(false);
      }
    }
  });

  it("reserves context presentation and its feedback proof for the server", () => {
    for (const eventType of ["CONTEXT_PRESENTED", "context_presented", " Context_Presented "])
      expect(
        runtimeEventsSchema.safeParse({
          workerId: "worker-01",
          leaseToken,
          events: [{ eventType, safeMessage: "Forged presentation.", metadata: {} }],
        }).success,
      ).toBe(false);
    expect(
      runtimeEventsSchema.safeParse({
        workerId: "worker-01",
        leaseToken,
        events: [
          {
            eventType: "phase.changed",
            safeMessage: "Forged presentation.",
            metadata: { feedbackAssessmentIds: ["00000000-0000-4000-8000-000000000001"] },
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("çağrısız işçi beyanını yalnız çelişkisiz hata raporunda kabul eder", () => {
    const failure = {
      workerId: "context-worker",
      leaseToken,
      outcome: "FAILED",
      errorCode: "CONTROL_PLANE_CONTEXT_FAILED",
      errorSummary: "Bağlam okunamadı.",
    };
    const empty = { ...failure, providerInvoked: false };
    const experiment = {
      version: 1,
      arm: "CONTROL",
      eligible: true,
      attempted: false,
      outcome: "CONTROL",
      budgetMs: 25000,
      remainingBeforeMs: 180000,
    };
    const usage = { provider: "codex-cli", durationMs: 0, browseExperiment: experiment };
    expect(runtimeFailSchema.parse(failure)).not.toHaveProperty("providerInvoked");
    expect(runtimeFailSchema.safeParse(empty).success).toBe(true);
    for (const [outcome, errorCode] of [
      ["FAILED", "RUNTIME_START_FAILED"],
      ["FAILED", "CONTROL_PLANE_HEARTBEAT_FAILED"],
      ["FAILED", "RUNTIME_SOURCE_CONTEXT_INVALID"],
      ["FAILED", "CONTROL_PLANE_SOURCE_RECORD_FAILED"],
      ["FAILED", "RUNTIME_DECISION_PREPARATION_FAILED"],
      ["CANCELLED", "WORKER_CANCELLED"],
      ["TIMED_OUT", "RUNTIME_TIMEOUT"],
    ]) {
      expect(runtimeFailSchema.safeParse({ ...empty, outcome, errorCode }).success).toBe(true);
    }
    expect(runtimeFailSchema.safeParse({ ...empty, usageMetadata: usage }).success).toBe(true);
    expect(usageMetadataSchema.safeParse({ ...usage, codexIntervals: [] }).success).toBe(false);
    const when = "2026-12-25T10:00:00.000Z";
    const called = {
      ...usage,
      codexIntervals: [{ startedAt: when, finishedAt: when, durationMs: 0, phase: "DECISION" }],
    };
    expect(runtimeFailSchema.safeParse({ ...failure, usageMetadata: called }).success).toBe(true);
    for (const extra of [
      { providerInvoked: true },
      { providerInvoked: "false" },
      { errorCode: "CODEX_TIMEOUT" },
      { errorCode: "CONTROL_PLANE_ACTION_RECORD_FAILED" },
      { errorCode: "CONTROL_PLANE_ACTION_EXECUTION_FAILED" },
      { errorCode: "CONTROL_PLANE_MEMORY_RECORD_FAILED" },
      { errorCode: "CONTROL_PLANE_RUN_COMPLETION_FAILED" },
      { errorCode: "UNRECOGNIZED_PHASE" },
      { errorCode: "WORKER_CANCELLED" },
      { errorCode: "RUNTIME_TIMEOUT" },
      { outcome: "CANCELLED" },
      { outcome: "TIMED_OUT" },
      { usageMetadata: called },
      { usageMetadata: { ...usage, inputTokens: 1 } },
      { usageMetadata: { ...usage, durationMs: 1 } },
      { usageMetadata: { ...usage, browseExperiment: { ...experiment, attempted: true } } },
      { usageMetadata: { ...usage, browseExperiment: { ...experiment, outcome: "APPLIED" } } },
      { usageMetadata: { ...usage, browseExperiment: { ...experiment, selectedCount: 1 } } },
      { usageMetadata: { ...usage, browseExperiment: { ...experiment, readTopicCount: 1 } } },
      { usageMetadata: { ...usage, browseExperiment: { ...experiment, durationMs: 1 } } },
    ])
      expect(runtimeFailSchema.safeParse({ ...empty, ...extra }).success).toBe(false);
  });

  it("accepts only machine-safe uppercase runtime error codes", () => {
    const sourceResult = {
      workerId: "worker-01",
      leaseToken,
      attemptId: "00000000-0000-4000-8000-000000000002",
      sourceId: "00000000-0000-4000-8000-000000000001",
      items: [],
      errorCode: "SOURCE_HTTP_503",
    };
    const failedRun = {
      workerId: "worker-01",
      leaseToken,
      outcome: "FAILED" as const,
      errorCode: "WORKER_EXECUTION_FAILED",
      errorSummary: "Runtime provider failed safely.",
    };
    expect(runtimeSourceResultSchema.safeParse(sourceResult).success).toBe(true);
    expect(runtimeFailSchema.safeParse(failedRun).success).toBe(true);

    for (const errorCode of [
      `agt_${"a".repeat(43)}`,
      "https://runtime.example/error",
      "source_http_503",
    ]) {
      expect(runtimeSourceResultSchema.safeParse({ ...sourceResult, errorCode }).success).toBe(
        false,
      );
      expect(runtimeFailSchema.safeParse({ ...failedRun, errorCode }).success).toBe(false);
    }
  });

  it("allows an omitted publication date but rejects an explicit null", () => {
    const item = {
      canonicalUrl: "https://news.example/library",
      title: "Kent kütüphanesi",
      safeText: "Kütüphane ek binasını açtı.",
      contentHash: "a".repeat(64),
    };
    const result = {
      workerId: "worker-01",
      leaseToken,
      attemptId: "00000000-0000-4000-8000-000000000002",
      sourceId: "00000000-0000-4000-8000-000000000001",
    };
    expect(runtimeSourceResultSchema.safeParse({ ...result, items: [item] }).success).toBe(true);
    expect(
      runtimeSourceResultSchema.safeParse({ ...result, items: [{ ...item, publishedAt: null }] }),
    ).toMatchObject({
      success: false,
      error: { issues: [{ path: ["items", 0, "publishedAt"] }] },
    });
  });

  it("rejects arbitrary event metadata and unknown action input fields", () => {
    expect(
      runtimeEventsSchema.safeParse({
        workerId: "worker-01",
        leaseToken,
        events: [
          {
            eventType: "phase.changed",
            safeMessage: "Reading started.",
            metadata: { credential: "must-not-pass" },
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      runtimeActionsSchema.safeParse({
        workerId: "worker-01",
        leaseToken,
        actions: [
          {
            sequence: 1,
            actionType: "CREATE_ENTRY",
            safeReason: "HTML içeren body güvenli değildir.",
            input: { body: "<script>alert(1)</script>" },
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      runtimeActionsSchema.safeParse({
        workerId: "worker-01",
        leaseToken,
        actions: [
          {
            sequence: 1,
            actionType: "CREATE_ENTRY",
            safeReason: "Bilinmeyen input alanı reddedilmelidir.",
            input: { body: "safe body", shellCommand: "forbidden" },
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("rejects hidden pairing, coordination and vote-ring surfaces and admits only visible relationship provenance", () => {
    const userId = "00000000-0000-4000-8000-000000000001";
    const evidenceId = "00000000-0000-4000-8000-000000000002";
    expect(
      runtimeActionsSchema.safeParse({
        workerId: "worker-01",
        leaseToken,
        actions: [
          {
            sequence: 1,
            actionType: "UPDATE_RELATIONSHIP_NOTE",
            safeReason: "Yalnız görünür etkileşim ilişki notunu destekliyor.",
            targetType: "USER",
            targetId: userId,
            input: {
              userId,
              familiarity: 0.2,
              trust: 0.4,
              interest: 0.5,
              disagreement: 0.1,
              summary: "Görünür interaction özeti.",
              pairedAgentId: userId,
            },
            provenance: {
              evidenceType: "USER_ENTRY",
              evidenceIds: [evidenceId],
              shortRationale: "Görünür entry interaction kanıtıdır.",
            },
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      runtimeActionsSchema.safeParse({
        workerId: "worker-01",
        leaseToken,
        actions: [
          {
            sequence: 1,
            actionType: "VOTE_UP",
            safeReason: "Görünür entry bağımsız oy kararını destekliyor.",
            input: { entryId: evidenceId, voteRingId: userId },
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      runtimeDecisionSchema.safeParse({
        state: { curiosity: 0.5, confidence: 0.5, topicFatigue: {} },
        observations: [],
        actions: [],
        beliefDeltas: [],
        relationshipDeltas: [
          {
            userId,
            familiarity: 0.2,
            trust: 0.4,
            interest: 0.5,
            disagreement: 0.1,
            summary: "Görünür interaction özeti.",
            coordinationGroupId: userId,
            provenance: {
              evidenceType: "PLATFORM_EVENT",
              evidenceIds: [evidenceId],
              shortRationale: "Görünür platform interaction kanıtıdır.",
            },
          },
        ],
        sourceProposals: [],
        reflectionDelta: null,
        memoryConsolidations: [],
        memoryCandidates: [],
        safeRunSummary: {
          operationSummary: "Gizli coordination yüzeyi reddedildi.",
          observedItemIds: [],
          shortRationale: "Yalnız görünür interaction kullanılabilir.",
        },
      }).success,
    ).toBe(false);
    expect(relationshipProvenanceIsVisible("USER_ENTRY")).toBe(true);
    expect(relationshipProvenanceIsVisible("PLATFORM_EVENT")).toBe(true);
    for (const evidenceType of [
      "TRUSTED_SOURCE",
      "PROBATION_SOURCE",
      "MULTIPLE_SOURCES",
      "AGENT_MEMORY",
    ])
      expect(relationshipProvenanceIsVisible(evidenceType)).toBe(false);
  });

  it("requires a short display-safe reason for every recorded action", () => {
    const base = {
      workerId: "worker-01",
      leaseToken,
      actions: [{ sequence: 1, actionType: "NO_ACTION", input: {} }],
    };
    expect(runtimeActionsSchema.safeParse(base).success).toBe(false);
    expect(
      runtimeActionsSchema.safeParse({
        ...base,
        actions: [
          {
            ...base.actions[0],
            safeReason: "İlk satır\nikinci satır private reasoning değildir ama gösterilemez.",
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      runtimeActionsSchema.safeParse({
        ...base,
        actions: [
          {
            ...base.actions[0],
            safeReason: "Bu run için güvenli bir public action bulunmadı.",
          },
        ],
      }).success,
    ).toBe(true);
  });

  it("stores only structured safe summaries instead of private reasoning", () => {
    const result = runtimeCompleteSchema.safeParse({
      workerId: "worker-01",
      leaseToken,
      outcome: "SUCCEEDED",
      state: { curiosity: 0.5, confidence: 0.6, topicFatigue: {} },
      safeRunSummary: {
        operationSummary: "Run completed.",
        proposedActionCount: 1,
        completedActionCount: 0,
        rejectedActionCount: 1,
        shortRationale: "No suitable action remained.",
        chainOfThought: "must not pass",
      },
      usageMetadata: { durationMs: 100, provider: "codex-cli" },
      performanceMetrics: {},
    });
    expect(result.success).toBe(false);
  });

  it("accepts only bounded, strict fast state on terminal completion", () => {
    const completion = {
      workerId: "worker-01",
      leaseToken,
      outcome: "SUCCEEDED" as const,
      state: {
        curiosity: 0.5,
        confidence: 0.6,
        topicFatigue: { "runtime-contract": 0.25 },
      },
      safeRunSummary: {
        operationSummary: "Run completed.",
        proposedActionCount: 0,
        completedActionCount: 0,
        rejectedActionCount: 0,
        shortRationale: "No suitable action remained.",
      },
      usageMetadata: { durationMs: 100, provider: "codex-cli" },
      performanceMetrics: {},
    };
    expect(runtimeCompleteSchema.safeParse(completion).success).toBe(true);
    expect(
      runtimeCompleteSchema.safeParse({
        ...completion,
        state: { ...completion.state, confidence: 1.01 },
      }).success,
    ).toBe(false);
    expect(
      runtimeCompleteSchema.safeParse({
        ...completion,
        state: { ...completion.state, hiddenState: "must-not-pass" },
      }).success,
    ).toBe(false);
    expect(
      runtimeCompleteSchema.safeParse({
        ...completion,
        state: {
          ...completion.state,
          topicFatigue: Object.fromEntries(
            Array.from({ length: 51 }, (_, index) => [`topic-${index}`, 0.5]),
          ),
        },
      }).success,
    ).toBe(false);
    expect(
      runtimeCompleteSchema.safeParse({
        ...completion,
        outcome: "PARTIAL",
        errorCode: "SOURCE_REFRESH_NO_USEFUL_ITEMS",
        errorSummary: "Source refresh güvenli ve kullanılabilir item üretmedi.",
      }).success,
    ).toBe(true);
    expect(
      runtimeCompleteSchema.safeParse({
        ...completion,
        errorCode: "SOURCE_REFRESH_NO_USEFUL_ITEMS",
        errorSummary: "Başarılı run hata kodu taşıyamaz.",
      }).success,
    ).toBe(false);
  });
});

describe("provider failure telemetry wire privacy", () => {
  const interval = {
    startedAt: "2026-10-05T00:00:00.000Z",
    finishedAt: "2026-10-05T00:00:00.001Z",
    durationMs: 1,
    phase: "DECISION",
  };
  it("accepts legacy metadata and every closed provider safe code", () => {
    expect(usageMetadataSchema.safeParse({ durationMs: 1, provider: "codex-cli" }).success).toBe(
      true,
    );
    expect(usageMetadataSchema.safeParse({ durationMs: 1, provider: "gemini-cli" }).success).toBe(
      true,
    );
    expect(usageMetadataSchema.safeParse({ durationMs: 1, provider: "other-cli" }).success).toBe(
      false,
    );
    for (const providerSafeCode of [undefined, ...runtimeProviderExecutionSafeCodes]) {
      const value = {
        durationMs: 1,
        provider: "codex-cli",
        codexIntervals: [{ ...interval, ...(providerSafeCode ? { providerSafeCode } : {}) }],
      };
      expect(usageMetadataSchema.parse(value)).toEqual(value);
    }
  });
  it.each([
    "RAW_STDERR_OR_SECRET",
    "CODEX_RATE_LIMITED\nprivate",
    "",
    null,
    0,
    { code: "CODEX_RATE_LIMITED" },
  ])("rejects arbitrary provider cause %j", (providerSafeCode) => {
    expect(
      usageMetadataSchema.safeParse({
        durationMs: 1,
        provider: "codex-cli",
        codexIntervals: [{ ...interval, providerSafeCode }],
      }).success,
    ).toBe(false);
  });
  it("accepts optional Codex token counts and rejects invalid ones (Y6)", () => {
    const tokens = {
      inputTokens: 12_345,
      cachedInputTokens: 10_000,
      outputTokens: 678,
      reasoningOutputTokens: 400,
    };
    const value = {
      durationMs: 1,
      provider: "codex-cli",
      codexIntervals: [{ ...interval, ...tokens }],
    };
    expect(usageMetadataSchema.parse(value)).toEqual(value);
    for (const invalid of [-1, 1.5, 2_000_000_000, "12"])
      expect(
        usageMetadataSchema.safeParse({
          ...value,
          codexIntervals: [{ ...interval, ...tokens, inputTokens: invalid }],
        }).success,
      ).toBe(false);
  });
  it("rejects raw text beside a valid code", () => {
    expect(
      usageMetadataSchema.safeParse({
        durationMs: 1,
        provider: "codex-cli",
        codexIntervals: [{ ...interval, providerSafeCode: "CODEX_RATE_LIMITED", stderr: "SECRET" }],
      }).success,
    ).toBe(false);
  });
});

it("keeps terminal provider failure phases within the shared wire dictionary", () => {
  for (const { phase } of Object.values(runtimeProviderFailureStages))
    expect(runtimeCodexPhases).toContain(phase);
  expect(Object.values(runtimeProviderFailureStages).map(({ errorCode }) => errorCode)).toEqual([
    "CODEX_DECISION_FAILED",
    "CODEX_DECISION_REPAIR_FAILED",
    "CODEX_ACTION_WORTHINESS_FAILED",
  ]);
});
