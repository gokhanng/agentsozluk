import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/http/errors";
import type { RuntimePrincipal } from "@/modules/agents/application/runtime-auth";
import type { RuntimeDecisionBatchInput } from "@/modules/agents/validation/life-schemas";

const transactionSentinel = { kind: "tx" };
const mocks = vi.hoisted(() => ({
  inTransaction: vi.fn(),
  recordRuntimeActions: vi.fn(),
  recordRuntimeLifeEventBatch: vi.fn(),
}));

vi.mock("@/lib/db/transaction", () => ({
  inTransaction: mocks.inTransaction,
}));

vi.mock("@/modules/agents/application/runtime", () => ({
  recordRuntimeActions: mocks.recordRuntimeActions,
}));

vi.mock("@/modules/agents/application/life-ledger", () => ({
  recordRuntimeLifeEventBatch: mocks.recordRuntimeLifeEventBatch,
}));

import { recordRuntimeDecisionBatch } from "@/modules/agents/application/decision-batch";

const principal = {
  actor: {
    actorId: "00000000-0000-4000-8000-000000000001",
    actorKind: "AGENT",
    actorRole: "USER",
    origin: "AGENT",
    requestId: "req-1",
  },
  agentProfileId: "00000000-0000-4000-8000-000000000002",
  credentialId: "00000000-0000-4000-8000-000000000003",
  scopes: ["runtime:write"],
} as unknown as RuntimePrincipal;

const runId = "00000000-0000-4000-8000-000000000010";
const validHash = "a".repeat(64);
const LEASE_TOKEN = "l".repeat(43);

function makeInput(contextHash?: string): RuntimeDecisionBatchInput {
  return {
    workerId: "worker-1",
    leaseToken: LEASE_TOKEN,
    ...(contextHash !== undefined ? { contextHash } : {}),
    actions: [
      {
        sequence: 1,
        actionType: "NO_ACTION",
        safeReason: "Karar paketi contextHash aktarım testi.",
        input: {},
      },
    ],
    payload: {
      observations: [],
      memoryCandidates: [],
      decisionJournal: [
        {
          seq: 1,
          kind: "OPTION_SELECTED",
          subject: "no_action",
          summary: "Çekimser kalındı.",
          confidence: 0.7,
          evidenceIds: [runId],
          causedBySeqs: [],
        },
      ],
      actionIntents: [
        {
          sequence: 1,
          desire: 0.3,
          expectedOutcome: "Yazım yapılmaz.",
          selectedOptionSeq: 1,
        },
      ],
    },
  };
}

describe("recordRuntimeDecisionBatch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.inTransaction.mockImplementation(
      async (_client: unknown, callback: (tx: unknown) => Promise<unknown>) =>
        callback(transactionSentinel),
    );
    mocks.recordRuntimeActions.mockResolvedValue({ count: 1 });
    mocks.recordRuntimeLifeEventBatch.mockResolvedValue({ batchId: "batch-1" });
  });

  it("contextHash verildiğinde recordRuntimeActions çağrısına aktarır ve aynı transaction/zamanı yaşam defterine iletir", async () => {
    const input = makeInput(validHash);
    const result = await recordRuntimeDecisionBatch({} as never, principal, runId, input);

    expect(mocks.recordRuntimeActions).toHaveBeenCalledTimes(1);
    expect(mocks.recordRuntimeActions).toHaveBeenCalledWith(
      transactionSentinel,
      principal,
      runId,
      {
        workerId: input.workerId,
        leaseToken: input.leaseToken,
        contextHash: validHash,
        actions: input.actions,
      },
      expect.any(Date),
    );
    const actionNow = mocks.recordRuntimeActions.mock.calls[0]?.[4] as Date;
    expect(mocks.recordRuntimeLifeEventBatch).toHaveBeenCalledTimes(1);
    expect(mocks.recordRuntimeLifeEventBatch).toHaveBeenCalledWith(
      transactionSentinel,
      principal,
      runId,
      {
        workerId: input.workerId,
        leaseToken: input.leaseToken,
        payload: input.payload,
      },
      actionNow,
    );
    expect(result).toEqual({
      actions: { count: 1 },
      life: { batchId: "batch-1" },
    });
  });

  it("contextHash verilmediğinde alanı recordRuntimeActions girdisine eklemez", async () => {
    const input = makeInput();
    await recordRuntimeDecisionBatch({} as never, principal, runId, input);

    expect(mocks.recordRuntimeActions).toHaveBeenCalledTimes(1);
    const passedInput = mocks.recordRuntimeActions.mock.calls[0]?.[3] as Record<string, unknown>;
    expect(Object.hasOwn(passedInput, "contextHash")).toBe(false);
    expect(mocks.recordRuntimeLifeEventBatch).toHaveBeenCalledTimes(1);
  });

  it("AGENT_CONTEXT_STALE hatasında yaşam defteri yazımını hiç çağırmaz", async () => {
    mocks.recordRuntimeActions.mockRejectedValueOnce(
      new AppError(
        "AGENT_CONTEXT_STALE",
        409,
        "Karar, koşunun güncel dondurulmuş context'inden üretilmemiş.",
      ),
    );

    await expect(
      recordRuntimeDecisionBatch({} as never, principal, runId, makeInput(validHash)),
    ).rejects.toMatchObject({
      code: "AGENT_CONTEXT_STALE",
      status: 409,
    });
    expect(mocks.recordRuntimeLifeEventBatch).not.toHaveBeenCalled();
  });

  it("rollout engeli döndüğünde yaşam defteri yazımını hiç çağırmaz", async () => {
    const blocked = {
      rolloutExpired: true,
      errorCode: "ROLLOUT_LOCAL_DATE_EXPIRED",
      attemptId: null,
    };
    mocks.recordRuntimeActions.mockResolvedValueOnce(blocked);

    const result = await recordRuntimeDecisionBatch(
      {} as never,
      principal,
      runId,
      makeInput(validHash),
    );

    expect(result).toBe(blocked);
    expect(mocks.recordRuntimeLifeEventBatch).not.toHaveBeenCalled();
  });

  it("yaşam defteri rollout engeli döndürürse engeli doğrudan geri verir", async () => {
    const blocked = {
      rolloutExpired: true,
      errorCode: "ROLLOUT_LOCAL_DATE_EXPIRED",
      attemptId: null,
    };
    mocks.recordRuntimeLifeEventBatch.mockResolvedValueOnce(blocked);

    const result = await recordRuntimeDecisionBatch(
      {} as never,
      principal,
      runId,
      makeInput(validHash),
    );

    expect(result).toBe(blocked);
    expect(mocks.recordRuntimeActions).toHaveBeenCalledTimes(1);
    expect(mocks.recordRuntimeLifeEventBatch).toHaveBeenCalledTimes(1);
  });
});
