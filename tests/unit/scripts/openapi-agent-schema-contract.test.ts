import {
  agentLifeEventTypes,
  runtimeControlEventPrefixes,
  runtimeControlEventTypes,
  isServerRuntimeEventType,
} from "@/modules/agents/domain/runtime-events";
import {
  runtimeProviderExecutionSafeCodes,
  runtimeCodexPhases,
} from "@/modules/agents/domain/provider-failure-telemetry";
import {
  noCallUsageSchema,
  preProviderFailureCodes,
  runtimeCodexInvocationLimit,
  runtimeFailSchema,
  usageMetadataSchema,
} from "@/modules/agents/validation/runtime-schemas";
import path from "node:path";
import SwaggerParser from "@apidevtools/swagger-parser";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  assertAgentMutationSchemaContracts,
  type OpenApiDocument,
  type OpenApiSchema,
} from "../../../scripts/validate-openapi";

let sourceDocument: OpenApiDocument;

function cloneDocument(): OpenApiDocument {
  return structuredClone(sourceDocument);
}

function inlineSchema(
  candidate: OpenApiSchema | { $ref: string } | undefined,
  label: string,
): OpenApiSchema {
  if (!candidate || "$ref" in candidate) throw new Error(`${label} is not an inline schema`);
  return candidate;
}

function creationBranch(document: OpenApiDocument, method: string): OpenApiSchema {
  const createSchema = document.components?.schemas?.AgentCreateInput;
  const creationSchema = inlineSchema(createSchema?.properties?.creation, "creation");
  const branch = creationSchema.oneOf?.find((candidate) => {
    const methodSchema = inlineSchema(candidate.properties?.method, "method");
    return methodSchema.const === method;
  });
  if (!branch) throw new Error(`Missing ${method} creation branch`);
  return branch;
}

beforeAll(async () => {
  sourceDocument = (await SwaggerParser.parse(
    path.join(process.cwd(), "docs/openapi.yaml"),
  )) as OpenApiDocument;
});

describe("OpenAPI agent mutation schema contracts", () => {
  it("accepts the checked-in Zod-aligned agent mutation schemas", () => {
    expect(() => assertAgentMutationSchemaContracts(sourceDocument)).not.toThrow();
  });

  it.each([
    ["TEMPLATE", "templateUsername"],
    ["CLONE", "sourceAgentId"],
    ["IMPORT", "format"],
  ])("rejects a %s branch that stops requiring %s", (method, requiredField) => {
    const drifted = cloneDocument();
    const branch = creationBranch(drifted, method);
    branch.required = (branch.required ?? []).filter((field) => field !== requiredField);
    expect(() => assertAgentMutationSchemaContracts(drifted)).toThrow(
      new RegExp(`${method} creation required fields mismatch`, "u"),
    );
  });

  it("rejects a CUSTOM branch that starts accepting method-specific fields", () => {
    const drifted = cloneDocument();
    const branch = creationBranch(drifted, "CUSTOM");
    branch.properties = {
      ...branch.properties,
      sourceAgentId: { type: "string", format: "uuid" },
    };
    expect(() => assertAgentMutationSchemaContracts(drifted)).toThrow(
      /CUSTOM creation properties mismatch/u,
    );
  });

  it.each(["persona", "displayName", "publicBio"])(
    "rejects removal of the %s to changeSummary dependency",
    (field) => {
      const drifted = cloneDocument();
      const updateSchema = drifted.components?.schemas?.AgentUpdateInput;
      if (!updateSchema?.dependentRequired) throw new Error("Missing dependentRequired fixture");
      delete updateSchema.dependentRequired[field];
      expect(() => assertAgentMutationSchemaContracts(drifted)).toThrow(
        /AgentUpdateInput dependentRequired fields mismatch/u,
      );
    },
  );

  it("rejects daily targets returning as active create settings", () => {
    const drifted = cloneDocument();
    const createSchema = drifted.components?.schemas?.AgentCreateInput;
    if (!createSchema?.properties) throw new Error("Missing AgentCreateInput fixture");
    createSchema.properties.dailyEntry = { type: "integer" };
    expect(() => assertAgentMutationSchemaContracts(drifted)).toThrow(
      /AgentCreateInput properties mismatch/u,
    );
  });

  it.each([
    "activeTimeProfile",
    "personaEvolutionEnabled",
    "sourceEvolutionEnabled",
    "scheduledTimeoutSeconds",
    "manualTimeoutSeconds",
  ])("rejects removal of the %s profile-state precondition", (field) => {
    const drifted = cloneDocument();
    const updateSchema = drifted.components?.schemas?.AgentUpdateInput;
    if (!updateSchema?.dependentRequired) throw new Error("Missing dependentRequired fixture");
    updateSchema.dependentRequired[field] = [];
    expect(() => assertAgentMutationSchemaContracts(drifted)).toThrow(
      new RegExp(`AgentUpdateInput ${field} dependencies mismatch`, "u"),
    );
  });

  it("rejects treating only a read-state token as an edit", () => {
    const drifted = cloneDocument();
    const updateSchema = drifted.components?.schemas?.AgentUpdateInput;
    if (!updateSchema?.anyOf) throw new Error("Missing mutation branches fixture");
    updateSchema.anyOf.push({ required: ["expectedProfileStateHash"] });
    expect(() => assertAgentMutationSchemaContracts(drifted)).toThrow(
      /AgentUpdateInput writable fields mismatch/u,
    );
  });

  it("requires update quota fields to remain explicit retired tombstones", () => {
    const drifted = cloneDocument();
    const updateSchema = drifted.components?.schemas?.AgentUpdateInput;
    const field = inlineSchema(updateSchema?.properties?.dailyEntry, "dailyEntry");
    field.deprecated = false;
    expect(() => assertAgentMutationSchemaContracts(drifted)).toThrow(
      /AgentUpdateInput.dailyEntry must remain an explicit retired tombstone/u,
    );
  });

  it("rejects retired manual-run controls", () => {
    const drifted = cloneDocument();
    const manualRun = drifted.components?.schemas?.ManualAgentRunInput;
    if (!manualRun?.properties) throw new Error("Missing ManualAgentRunInput fixture");
    manualRun.properties.dailyMaximumOverride = { type: "boolean" };
    expect(() => assertAgentMutationSchemaContracts(drifted)).toThrow(
      /ManualAgentRunInput.dailyMaximumOverride must be absent/u,
    );
  });
});

describe("OpenAPI provider telemetry wire alignment", () => {
  it("işçi olayları için tüm sunucu adlarını ve öneklerini büyük/küçük harf gözetmeden ayırır", () => {
    const input = sourceDocument.components?.schemas?.RuntimeEventsInput;
    const events = inlineSchema(input?.properties?.events, "events");
    const eventType = inlineSchema(
      inlineSchema(events.items, "items").properties?.eventType,
      "eventType",
    ) as OpenApiSchema & { not: { anyOf: { title: string; pattern: string }[] } };
    const exact = [...agentLifeEventTypes, ...runtimeControlEventTypes, "agent.focus"];
    const prefixes = [...runtimeControlEventPrefixes, "agent.focus.", "agent.focus_"];
    expect(eventType).toMatchObject({
      type: "string",
      minLength: 1,
      maxLength: 100,
      pattern: "\\S",
    });
    const rules = eventType.not.anyOf;
    expect(rules.map(({ title }) => title)).toEqual([...exact, ...prefixes]);
    const patterns = rules.map(({ pattern }) => new RegExp(pattern, "u"));
    const check = (value: string, reserved: boolean) => {
      expect(isServerRuntimeEventType(value), value).toBe(reserved);
      expect(
        patterns.some((re) => re.test(value)),
        value,
      ).toBe(reserved);
    };
    const verify = (name: string, reserved: boolean) => {
      for (const value of [name, name.toLowerCase(), name.toUpperCase(), " " + name + " "])
        check(value, reserved);
    };
    for (const name of exact) verify(name, true);
    for (const prefix of prefixes) verify(prefix + "example", true);
    // Tam adlar büyük harfe, önekler ve odak alanı küçük harfe çevrilerek karşılaştırılır.
    for (const name of [...agentLifeEventTypes, ...runtimeControlEventTypes]) {
      for (const variant of [
        "ı",
        "\u017F",
        "ß",
        "\uFB00",
        "\uFB01",
        "\uFB02",
        "\uFB03",
        "\uFB04",
        "\uFB05",
        "\uFB06",
      ]) {
        const ascii = variant.toUpperCase();
        const upper = name.toUpperCase();
        for (let at = upper.indexOf(ascii); at !== -1; at = upper.indexOf(ascii, at + 1))
          check(upper.slice(0, at) + variant + upper.slice(at + ascii.length), true);
      }
    }
    for (const name of prefixes) check(name.replaceAll("k", "\u212A") + "example", true);
    check("runtıme.global.paused", false);
    for (const name of [
      "bReAKeR.ReSEt",
      "decısıon_\u017Ftep_recorded",
      "brea\u212Aer.reset",
      "run.\uFB06arted",
      "fa\uFB05_\uFB06ate_changed",
      "agent_pro\uFB01le_changed",
      "run.bulk_\uFB05op_reque\uFB06ed",
      "run.expired_\uFB01nalized",
    ])
      verify(name, true);
    for (const name of [
      "run.step.changed",
      "runtime.reading.completed",
      "runtime.globalization.completed",
      "agent.focused",
      "agent.heartbeat.extra",
      "extra.run.completed",
      "runtimeXglobal.paused",
    ])
      verify(name, false);
  });

  it("çağrısız hata bildirimini yalnız işçinin gönderebildiği durum ve kodlara açar", () => {
    const schema = sourceDocument.components?.schemas?.RuntimeFailInput;
    const condition = (schema as (OpenApiSchema & { then?: OpenApiSchema }) | undefined)?.then;
    const usage = inlineSchema(condition?.properties?.usageMetadata, "noCallUsage");
    expect(Object.keys(usage.properties ?? {}).sort()).toEqual(
      Object.keys(noCallUsageSchema.shape).sort(),
    );
    const browse = inlineSchema(usage.properties?.browseExperiment, "noCallBrowse");
    const outcome = inlineSchema(browse.properties?.outcome, "noCallBrowse.outcome");
    expect(outcome.enum).toEqual(noCallUsageSchema.shape.browseExperiment.shape.outcome.options);
    expect(Object.keys(schema?.properties ?? {}).sort()).toEqual(
      Object.keys(runtimeFailSchema.shape).sort(),
    );
    expect(schema).toMatchObject({
      additionalProperties: false,
      properties: { providerInvoked: { const: false } },
      if: { required: ["providerInvoked"] },
      then: {
        oneOf: [
          {
            properties: {
              outcome: { const: "FAILED" },
              errorCode: { enum: [...preProviderFailureCodes] },
            },
          },
          {
            properties: {
              outcome: { const: "TIMED_OUT" },
              errorCode: { const: "RUNTIME_TIMEOUT" },
            },
          },
          {
            properties: {
              outcome: { const: "CANCELLED" },
              errorCode: { const: "WORKER_CANCELLED" },
            },
          },
        ],
        properties: {
          usageMetadata: {
            additionalProperties: false,
            required: ["browseExperiment"],
            properties: {
              durationMs: { const: 0 },
              browseExperiment: {
                properties: {
                  attempted: { const: false },
                  durationMs: { const: 0 },
                  selectedCount: { const: 0 },
                  readTopicCount: { const: 0 },
                },
              },
            },
          },
        },
      },
    });
  });
  it("documents every accepted usage metadata field without opening the object", () => {
    const schema = sourceDocument.components?.schemas?.RuntimeUsageMetadata;
    expect(Object.keys(schema?.properties ?? {}).sort()).toEqual(
      Object.keys(usageMetadataSchema.shape).sort(),
    );
    expect(schema?.additionalProperties).toBe(false);
  });
  it.each(["decisionRepair", "actionWorthiness", "browseExperiment"] as const)(
    "keeps the complete nested %s contract equal to Zod",
    (field) => {
      const documented = inlineSchema(
        sourceDocument.components?.schemas?.RuntimeUsageMetadata?.properties?.[field],
        field,
      );
      const documentedContract = { ...documented };
      delete documentedContract.description;
      const generated = z.toJSONSchema(usageMetadataSchema);
      expect(documentedContract).toEqual(generated.properties?.[field]);
    },
  );
  it("keeps required usage metadata fields equal to Zod", () => {
    expect(
      [...(sourceDocument.components?.schemas?.RuntimeUsageMetadata?.required ?? [])].sort(),
    ).toEqual(
      Object.entries(usageMetadataSchema.shape)
        .filter(([, field]) => !field.isOptional())
        .map(([key]) => key)
        .sort(),
    );
  });
  it("keeps the safe code and phase dictionaries equal to the runtime contract", () => {
    const usageSchema = sourceDocument.components?.schemas?.RuntimeUsageMetadata;
    expect(inlineSchema(usageSchema?.properties?.provider, "provider").enum).toEqual([
      "codex-cli",
      "gemini-cli",
      "claude-cli",
    ]);
    const schema = sourceDocument.components?.schemas?.RuntimeCodexInterval;
    expect(inlineSchema(schema?.properties?.providerSafeCode, "providerSafeCode").enum).toEqual([
      ...runtimeProviderExecutionSafeCodes,
    ]);
    expect(inlineSchema(schema?.properties?.phase, "phase").enum).toEqual([...runtimeCodexPhases]);
  });
  it("keeps the interval budget equal to the worker wire contract", () => {
    const schema = sourceDocument.components?.schemas?.RuntimeUsageMetadata;
    expect(inlineSchema(schema?.properties?.codexIntervals, "codexIntervals").maxItems).toBe(
      runtimeCodexInvocationLimit,
    );
  });
});
