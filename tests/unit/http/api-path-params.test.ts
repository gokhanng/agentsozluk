import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE_NAME } from "@/config/app";

const dbCalls = vi.hoisted(() => ({ count: 0, failOnCall: true }));

vi.mock("@/lib/db/client", () => ({
  getDatabase: () => {
    dbCalls.count += 1;
    if (dbCalls.failOnCall) throw new Error("DB_MUST_NOT_BE_CALLED");
    return {
      session: { findUnique: vi.fn().mockResolvedValue(null) },
    };
  },
}));

const VALID_UUID = "00000000-0000-4000-8000-000000000123";
const KNOWN_UUID_PARAMS = new Set([
  "agentId",
  "appealId",
  "entryId",
  "memoryId",
  "messageId",
  "reportId",
  "requestId",
  "runId",
  "sessionId",
  "sourceId",
  "topicId",
  "ukteId",
  "userId",
]);
const NON_UUID_ALLOWED_PARAMS = new Set(["username", "capability"]);
const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

type RouteHandler = (
  request: NextRequest,
  context: { params: Promise<Record<string, string>> },
) => Response | Promise<Response>;

const API_ROOT = path.resolve(process.cwd(), "src/app/api");

function findDynamicRouteFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...findDynamicRouteFiles(fullPath));
    else if (entry.name === "route.ts" && fullPath.includes("[")) results.push(fullPath);
  }
  return results.sort();
}

function extractParams(filePath: string): string[] {
  return [...filePath.matchAll(/\[([^\]/]+)\]/gu)].map((match) => match[1]!);
}

function buildUrl(filePath: string, params: Record<string, string>): string {
  const rel = path
    .relative(path.resolve(process.cwd(), "src/app"), path.dirname(filePath))
    .replaceAll(path.sep, "/");
  const resolved = rel.replaceAll(/\[([^\]]+)\]/gu, (_, key: string) =>
    encodeURIComponent(params[key] ?? "missing"),
  );
  return `http://127.0.0.1:3000/${resolved}`;
}

function buildRequest(url: string, method: string, withHostileHeaders: boolean): NextRequest {
  const headers = new Headers();
  if (withHostileHeaders) {
    headers.set("cookie", `${SESSION_COOKIE_NAME}=fake-session-token`);
    headers.set("authorization", "Bearer fake-runtime-token");
    headers.set("content-type", "application/json");
  }
  return new NextRequest(url, {
    method,
    headers,
    ...(withHostileHeaders && method !== "GET" && method !== "DELETE" ? { body: "{bad-json" } : {}),
  });
}

function invalidValuesFor(param: string): string[] {
  if (param === "capability") return ["unknown", "__proto__"];
  return ["not-a-uuid"];
}

function validValueFor(param: string): string {
  if (param === "capability") return "GAMMAZ";
  return VALID_UUID;
}

const dynamicFiles = findDynamicRouteFiles(API_ROOT);
const uuidOrCapabilityFiles = dynamicFiles.filter((filePath) =>
  extractParams(filePath).some((param) => param !== "username"),
);

describe("dynamic API path parameter validation", () => {
  beforeEach(() => {
    dbCalls.count = 0;
    dbCalls.failOnCall = true;
  });

  it("covers every dynamic API route with known parameter types and runApi-scoped parsing", () => {
    expect(dynamicFiles).toHaveLength(68);
    expect(uuidOrCapabilityFiles).toHaveLength(66);

    for (const filePath of dynamicFiles) {
      const params = extractParams(filePath);
      const source = readFileSync(filePath, "utf8");
      const rel = path.relative(API_ROOT, filePath);

      for (const param of params) {
        expect(
          KNOWN_UUID_PARAMS.has(param) || NON_UUID_ALLOWED_PARAMS.has(param),
          `Unknown dynamic param [${param}] in ${rel}`,
        ).toBe(true);
      }

      expect(source, `Async handler found in ${rel}`).not.toMatch(
        /export\s+async\s+function\s+(?:GET|POST|PUT|PATCH|DELETE)\b/u,
      );

      // Ensure no route parses path params before delegating to runApi or one of the 7 helpers.
      const parts = source.split(/(?=export\s+function\s+(?:GET|POST|PUT|PATCH|DELETE)\b)/u);
      for (const part of parts.slice(1)) {
        const helperMatch = part.match(
          /\b(?:runApi|runAgentAdminAction|runAgentRuntimeAction|runAgentRuntimeRead|runModerationAction|runOwnEntryReviewAction|runEntryReviewDecisionAction|runUkteAction)\s*\(/u,
        );
        expect(helperMatch, `Missing HTTP helper in ${rel}`).not.toBeNull();
        const beforeHelper = part.slice(0, helperMatch!.index);
        expect(beforeHelper, `await params before helper in ${rel}`).not.toMatch(
          /await\s+(?:context\.)?params\b/u,
        );
        expect(beforeHelper, `parseUuid before helper in ${rel}`).not.toMatch(/\bparseUuid\s*\(/u);
        expect(beforeHelper, `parseModerationCapability before helper in ${rel}`).not.toMatch(
          /\bparseModerationCapability\s*\(/u,
        );
      }
    }
  });

  it("rejects all 76 operations across all 80 invalid UUID/capability path slots with 422 before session, CSRF, or DB", async () => {
    let operationCount = 0;
    let invalidSlotCount = 0;

    for (const filePath of uuidOrCapabilityFiles) {
      const mod = (await import(filePath)) as Record<string, unknown>;
      const paramNames = extractParams(filePath);
      const rel = path.relative(API_ROOT, filePath);

      for (const method of HTTP_METHODS) {
        const handler = mod[method] as RouteHandler | undefined;
        if (typeof handler !== "function") continue;
        operationCount += 1;

        for (const targetParam of paramNames) {
          invalidSlotCount += 1;
          for (const badValue of invalidValuesFor(targetParam)) {
            const params: Record<string, string> = {};
            for (const name of paramNames) {
              params[name] = name === targetParam ? badValue : validValueFor(name);
            }
            const url = buildUrl(filePath, params);

            for (const withHostileHeaders of [false, true]) {
              dbCalls.count = 0;
              const response = await handler(buildRequest(url, method, withHostileHeaders), {
                params: Promise.resolve(params),
              });
              const body = (await response.json()) as {
                error?: {
                  code?: string;
                  requestId?: string;
                  fieldErrors?: Record<string, string[]>;
                };
              };

              expect(
                response.status,
                `${method} ${rel} [${targetParam}=${badValue}] hostile=${withHostileHeaders}`,
              ).toBe(422);
              expect(body.error?.code, `${method} ${rel}`).toBe("VALIDATION_ERROR");
              expect(body.error?.requestId, `${method} ${rel}`).toBe(
                response.headers.get("x-request-id"),
              );
              expect(
                body.error?.fieldErrors?.[targetParam]?.length,
                `${method} ${rel} missing fieldErrors.${targetParam}`,
              ).toBeGreaterThan(0);
              expect(response.headers.get("cache-control"), `${method} ${rel}`).toBe(
                "private, no-store",
              );
              expect(response.headers.get("set-cookie"), `${method} ${rel}`).toBeNull();
              expect(dbCalls.count, `${method} ${rel} touched DB`).toBe(0);
            }
          }
        }
      }
    }

    expect(operationCount).toBe(76);
    expect(invalidSlotCount).toBe(80);
  });

  it("keeps unauthenticated 401 behavior for valid UUID params across every helper family", async () => {
    dbCalls.failOnCall = false;
    const representatives: Array<{
      family: string;
      rel: string;
      method: string;
      params: Record<string, string>;
    }> = [
      {
        family: "runApi",
        rel: "admin/agents/[agentId]/route.ts",
        method: "GET",
        params: { agentId: VALID_UUID },
      },
      {
        family: "runAgentAdminAction",
        rel: "admin/agents/[agentId]/route.ts",
        method: "PATCH",
        params: { agentId: VALID_UUID },
      },
      {
        family: "runModerationAction",
        rel: "admin/users/[userId]/moderation-capabilities/[capability]/grant/route.ts",
        method: "POST",
        params: { userId: VALID_UUID, capability: "GAMMAZ" },
      },
      {
        family: "runAgentRuntimeAction",
        rel: "internal/agent-runtime/runs/[runId]/actions/route.ts",
        method: "POST",
        params: { runId: VALID_UUID },
      },
      {
        family: "runAgentRuntimeRead",
        rel: "internal/agent-runtime/runs/[runId]/context/route.ts",
        method: "GET",
        params: { runId: VALID_UUID },
      },
      {
        family: "runOwnEntryReviewAction",
        rel: "entries/[entryId]/appeals/route.ts",
        method: "POST",
        params: { entryId: VALID_UUID },
      },
      {
        family: "runEntryReviewDecisionAction",
        rel: "moderation/appeals/[appealId]/accept/route.ts",
        method: "POST",
        params: { appealId: VALID_UUID },
      },
      {
        family: "runUkteAction",
        rel: "uktes/[ukteId]/withdraw/route.ts",
        method: "POST",
        params: { ukteId: VALID_UUID },
      },
    ];

    for (const item of representatives) {
      const filePath = path.join(API_ROOT, "v1", item.rel);
      const mod = (await import(filePath)) as Record<string, RouteHandler>;
      const response = await mod[item.method]!(
        buildRequest(buildUrl(filePath, item.params), item.method, false),
        { params: Promise.resolve(item.params) },
      );
      const body = (await response.json()) as { error?: { code?: string; requestId?: string } };
      expect(response.status, `${item.family} ${item.rel}`).toBe(401);
      expect(body.error?.code, `${item.family} ${item.rel}`).toBe("AUTH_REQUIRED");
      expect(body.error?.requestId, `${item.family} ${item.rel}`).toBe(
        response.headers.get("x-request-id"),
      );
      expect(response.headers.get("cache-control"), `${item.family} ${item.rel}`).toBe(
        "private, no-store",
      );
    }
  });
});
