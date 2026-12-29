import { getEventListeners } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE_NAME } from "@/config/app";
import { AppError } from "@/lib/http/errors";
import {
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  DEFAULT_POLL_INTERVAL_MS,
  createAdminRuntimeEventsStream,
} from "@/lib/http/runtime-events-stream";

const mocks = vi.hoisted(() => ({
  requestSession: vi.fn(),
  sessionToken: vi.fn(),
  authorizeAgentAdmin: vi.fn(),
  listRuntimeEventsForActiveSession: vi.fn(),
  getDatabase: vi.fn(),
}));

vi.mock("@/lib/auth/request-session", () => ({
  requestSession: mocks.requestSession,
  sessionToken: mocks.sessionToken,
}));

vi.mock("@/modules/agents", () => ({
  authorizeAgentAdmin: mocks.authorizeAgentAdmin,
}));

vi.mock("@/modules/agents/application/runtime-events-stream", () => ({
  listRuntimeEventsForActiveSession: mocks.listRuntimeEventsForActiveSession,
}));

vi.mock("@/lib/db/client", () => ({
  getDatabase: mocks.getDatabase,
}));

import { GET, HEAD } from "@/app/api/v1/admin/agent-runtime/events/route";

const ORIGIN = "http://localhost:3000";
const MAX_PG_BIGINT = "9223372036854775807";
const OVER_MAX_PG_BIGINT = "9223372036854775808";
const SSE_CONTENT_TYPE = "text/event-stream; charset=utf-8";
const SSE_CACHE_CONTROL = "private, no-cache, no-store, no-transform";

function makeSession(overrides: Partial<{ id: string; userId: string }> = {}) {
  return {
    id: overrides.id ?? "session-1",
    userId: overrides.userId ?? "user-admin-1",
    user: {
      id: overrides.userId ?? "user-admin-1",
      role: "ADMIN",
      status: "ACTIVE",
      username: "admin",
      displayName: "Admin",
    },
    expiryExtended: false,
  };
}

function makeRequest(
  path = "/api/v1/admin/agent-runtime/events",
  init: { method?: string; headers?: Record<string, string>; signal?: AbortSignal } = {},
) {
  return new NextRequest(`${ORIGIN}${path}`, {
    method: init.method ?? "GET",
    headers: {
      cookie: `${SESSION_COOKIE_NAME}=raw-token-1`,
      ...init.headers,
    },
    ...(init.signal ? { signal: init.signal } : {}),
  });
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const decoder = new TextDecoder();

describe("createAdminRuntimeEventsStream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T04:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("does not poll while unread and cleans up listeners on cancel or abort", async () => {
    const controller = new AbortController();
    const fetchEvents = vi.fn().mockResolvedValue([{ id: "1" }]);
    const stream = createAdminRuntimeEventsStream({
      signal: controller.signal,
      fetchEvents,
    });

    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchEvents).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(1);

    await stream.cancel();
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops polling during slow consumption and advances cursor monotonically", async () => {
    const controller = new AbortController();
    const fetchEvents = vi
      .fn()
      .mockResolvedValueOnce([{ id: "10" }, { id: "8" }])
      .mockResolvedValueOnce([{ id: "11" }]);
    const stream = createAdminRuntimeEventsStream({
      signal: controller.signal,
      fetchEvents,
    });
    const reader = stream.getReader();

    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(decoder.decode(first.value)).toBe(
      `id: 10\ndata: {"id":"10"}\n\nid: 8\ndata: {"id":"8"}\n\n`,
    );
    expect(fetchEvents).toHaveBeenCalledTimes(1);
    expect(fetchEvents).toHaveBeenNthCalledWith(1, undefined, expect.any(AbortSignal));

    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchEvents).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    const second = await reader.read();
    expect(second.done).toBe(false);
    expect(decoder.decode(second.value)).toBe(`id: 11\ndata: {"id":"11"}\n\n`);
    expect(fetchEvents).toHaveBeenNthCalledWith(2, 10n, expect.any(AbortSignal));

    await reader.cancel();
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });

  it("paces consecutive non-empty backlog reads by pollIntervalMs and cleans up on cancel/abort", async () => {
    const controller = new AbortController();
    const fetchEvents = vi
      .fn()
      .mockResolvedValueOnce([{ id: "1" }])
      .mockResolvedValueOnce([{ id: "2" }])
      .mockResolvedValueOnce([{ id: "3" }])
      .mockResolvedValueOnce([{ id: "4" }])
      .mockResolvedValueOnce([{ id: "5" }]);
    const stream = createAdminRuntimeEventsStream({
      signal: controller.signal,
      fetchEvents,
    });
    const reader = stream.getReader();

    const first = await reader.read();
    expect(decoder.decode(first.value)).toBe(`id: 1\ndata: {"id":"1"}\n\n`);
    expect(fetchEvents).toHaveBeenCalledTimes(1);

    for (let index = 2; index <= 5; index += 1) {
      const readPromise = reader.read();
      await vi.advanceTimersByTimeAsync(DEFAULT_POLL_INTERVAL_MS - 1);
      expect(fetchEvents).toHaveBeenCalledTimes(index - 1);
      expect(vi.getTimerCount()).toBe(1);

      await vi.advanceTimersByTimeAsync(1);
      const chunk = await readPromise;
      expect(chunk.done).toBe(false);
      expect(decoder.decode(chunk.value)).toBe(`id: ${index}\ndata: {"id":"${index}"}\n\n`);
      expect(fetchEvents).toHaveBeenCalledTimes(index);
    }

    const cancelledRead = reader.read();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchEvents).toHaveBeenCalledTimes(5);
    expect(vi.getTimerCount()).toBe(1);

    await reader.cancel();
    expect(await cancelledRead).toEqual({ done: true, value: undefined });
    expect(fetchEvents).toHaveBeenCalledTimes(5);
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });

  it("aborts the stream-owned signal passed to fetchEvents on cancel even when outer signal stays open", async () => {
    const controller = new AbortController();
    const pending = deferred<readonly { id: string }[]>();
    let receivedSignal: AbortSignal | undefined;
    const fetchEvents = vi.fn().mockImplementation((_cursor, signal: AbortSignal) => {
      receivedSignal = signal;
      return pending.promise;
    });
    const stream = createAdminRuntimeEventsStream({
      signal: controller.signal,
      fetchEvents,
    });
    const reader = stream.getReader();

    const readPromise = reader.read();
    await vi.advanceTimersByTimeAsync(0);
    expect(receivedSignal?.aborted).toBe(false);
    expect(controller.signal.aborted).toBe(false);

    await reader.cancel();
    expect(receivedSignal?.aborted).toBe(true);
    expect(controller.signal.aborted).toBe(false);

    pending.resolve([{ id: "42" }]);
    expect(await readPromise).toEqual({ done: true, value: undefined });
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });

  it("clears timer and removes abort listener when aborted during waitForNextPoll", async () => {
    const controller = new AbortController();
    const fetchEvents = vi.fn().mockResolvedValue([]);
    const stream = createAdminRuntimeEventsStream({
      signal: controller.signal,
      fetchEvents,
    });
    const reader = stream.getReader();

    const readPromise = reader.read();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchEvents).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    controller.abort();
    const result = await readPromise;
    expect(result).toEqual({ done: true, value: undefined });
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });

  it("clears timer and removes abort listener when cancelled during waitForNextPoll", async () => {
    const controller = new AbortController();
    const fetchEvents = vi.fn().mockResolvedValue([]);
    const stream = createAdminRuntimeEventsStream({
      signal: controller.signal,
      fetchEvents,
    });
    const reader = stream.getReader();

    const readPromise = reader.read();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchEvents).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    await reader.cancel();
    const result = await readPromise;
    expect(result).toEqual({ done: true, value: undefined });
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });

  it("does not enqueue or leak listeners when aborted or cancelled during in-flight fetchEvents", async () => {
    const cases: Array<{ mode: "abort" | "cancel"; outcome: "resolve" | "reject" }> = [
      { mode: "abort", outcome: "resolve" },
      { mode: "abort", outcome: "reject" },
      { mode: "cancel", outcome: "resolve" },
      { mode: "cancel", outcome: "reject" },
    ];
    for (const testCase of cases) {
      const controller = new AbortController();
      const pending = deferred<readonly { id: string }[]>();
      const fetchEvents = vi.fn().mockReturnValue(pending.promise);
      const stream = createAdminRuntimeEventsStream({
        signal: controller.signal,
        fetchEvents,
      });
      const reader = stream.getReader();
      const readPromise = reader.read();
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchEvents).toHaveBeenCalledTimes(1);

      if (testCase.mode === "abort") {
        controller.abort();
      } else {
        await reader.cancel();
      }

      if (testCase.outcome === "resolve") {
        pending.resolve([{ id: "99" }]);
      } else {
        pending.reject(new Error("boom"));
      }

      const result = await readPromise;
      expect(result).toEqual({ done: true, value: undefined });
      expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it("emits heartbeat after silence, paces post-heartbeat poll, tolerates backward clock jumps, and skips heartbeat on fetch error", async () => {
    let clock = 10_000;
    const controller = new AbortController();
    const fetchEvents = vi.fn().mockResolvedValue([]);
    const stream = createAdminRuntimeEventsStream({
      signal: controller.signal,
      now: () => clock,
      fetchEvents,
    });
    const reader = stream.getReader();

    const readPromise = reader.read();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchEvents).toHaveBeenCalledTimes(1);

    // Move clock backwards; elapsedMs must clamp to 0 instead of triggering an early heartbeat.
    clock = 5_000;
    await vi.advanceTimersByTimeAsync(DEFAULT_POLL_INTERVAL_MS);
    expect(fetchEvents).toHaveBeenCalledTimes(2);

    // Advance clock to heartbeat threshold without exceeding it yet.
    clock = 5_000 + DEFAULT_HEARTBEAT_INTERVAL_MS - 1;
    await vi.advanceTimersByTimeAsync(DEFAULT_POLL_INTERVAL_MS);
    expect(fetchEvents).toHaveBeenCalledTimes(3);

    // Cross heartbeat threshold on the next full pollIntervalMs tick (never shorter).
    clock = 5_000 + DEFAULT_HEARTBEAT_INTERVAL_MS;
    await vi.advanceTimersByTimeAsync(DEFAULT_POLL_INTERVAL_MS - 1);
    expect(fetchEvents).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(1);
    const chunk = await readPromise;
    expect(chunk.done).toBe(false);
    expect(decoder.decode(chunk.value)).toBe(": heartbeat\n\n");
    const callsAfterHeartbeat = fetchEvents.mock.calls.length;

    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchEvents).toHaveBeenCalledTimes(callsAfterHeartbeat);

    // Post-heartbeat read is also paced by pollIntervalMs; error at boundary closes without heartbeat.
    fetchEvents.mockRejectedValueOnce(new AppError("FORBIDDEN", 403, "Yetki yok."));
    const endPromise = reader.read();
    await vi.advanceTimersByTimeAsync(DEFAULT_POLL_INTERVAL_MS - 1);
    expect(fetchEvents).toHaveBeenCalledTimes(callsAfterHeartbeat);

    clock += DEFAULT_HEARTBEAT_INTERVAL_MS;
    await vi.advanceTimersByTimeAsync(1);
    const end = await endPromise;
    expect(end).toEqual({ done: true, value: undefined });
    expect(fetchEvents).toHaveBeenCalledTimes(callsAfterHeartbeat + 1);
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });

  it("falls back to default intervals when non-finite or < 1 values are passed", async () => {
    const controller = new AbortController();
    const fetchEvents = vi.fn().mockResolvedValue([]);
    const stream = createAdminRuntimeEventsStream({
      signal: controller.signal,
      pollIntervalMs: Number.NaN,
      heartbeatIntervalMs: 0,
      fetchEvents,
    });
    const reader = stream.getReader();

    const readPromise = reader.read();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchEvents).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(DEFAULT_POLL_INTERVAL_MS - 1);
    expect(fetchEvents).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(fetchEvents).toHaveBeenCalledTimes(2);

    await reader.cancel();
    expect(await readPromise).toEqual({ done: true, value: undefined });
  });
});

describe("/api/v1/admin/agent-runtime/events route", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T04:00:00.000Z"));
    mocks.getDatabase.mockReset();
    mocks.requestSession.mockReset();
    mocks.sessionToken.mockReset();
    mocks.authorizeAgentAdmin.mockReset();
    mocks.listRuntimeEventsForActiveSession.mockReset();
    const db = {};
    const session = makeSession();
    mocks.getDatabase.mockReturnValue(db);
    mocks.requestSession.mockResolvedValue(session);
    mocks.sessionToken.mockReturnValue("raw-token-1");
    mocks.authorizeAgentAdmin.mockResolvedValue(undefined);
    mocks.listRuntimeEventsForActiveSession.mockResolvedValue([{ id: "10", eventType: "TEST" }]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("does not poll on unread GET and leaves zero timers and listeners after cancel", async () => {
    const req = makeRequest();
    const response = await GET(req);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(SSE_CONTENT_TYPE);
    expect(response.headers.get("Cache-Control")).toBe(SSE_CACHE_CONTROL);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(mocks.listRuntimeEventsForActiveSession).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);

    await response.body?.cancel();
    expect(getEventListeners(req.signal, "abort")).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("handles authorized SSE and poll HEAD without starting a stream or polling", async () => {
    for (const handler of [HEAD, GET]) {
      const sseReq = makeRequest("/api/v1/admin/agent-runtime/events", { method: "HEAD" });
      const sseRes = await handler(sseReq);
      expect(sseRes.status).toBe(200);
      expect(sseRes.body).toBeNull();
      expect(sseRes.headers.get("Content-Type")).toBe(SSE_CONTENT_TYPE);
      expect(sseRes.headers.get("Cache-Control")).toBe(SSE_CACHE_CONTROL);

      const pollReq = makeRequest("/api/v1/admin/agent-runtime/events?poll=1", { method: "HEAD" });
      const pollRes = await handler(pollReq);
      expect(pollRes.status).toBe(200);
      expect(pollRes.body).toBeNull();
      expect(pollRes.headers.get("Content-Type")).toBe("application/json");
      expect(pollRes.headers.get("Cache-Control")).toBe("private, no-store");
    }

    expect(mocks.authorizeAgentAdmin).toHaveBeenCalledTimes(4);
    expect(mocks.listRuntimeEventsForActiveSession).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("strips body on unauthenticated, non-admin, and invalid-cursor HEAD responses", async () => {
    mocks.requestSession.mockRejectedValueOnce(new AppError("AUTH_REQUIRED", 401, "Giriş yapın."));
    const unauthHead = await HEAD(makeRequest(undefined, { method: "HEAD" }));
    expect(unauthHead.status).toBe(401);
    expect(unauthHead.body).toBeNull();

    mocks.requestSession.mockRejectedValueOnce(new AppError("AUTH_REQUIRED", 401, "Giriş yapın."));
    const unauthGetHead = await GET(makeRequest(undefined, { method: "HEAD" }));
    expect(unauthGetHead.status).toBe(401);
    expect(unauthGetHead.body).toBeNull();

    mocks.authorizeAgentAdmin.mockRejectedValueOnce(
      new AppError("FORBIDDEN", 403, "Admin yetkisi gerekli."),
    );
    const nonAdminHead = await HEAD(makeRequest(undefined, { method: "HEAD" }));
    expect(nonAdminHead.status).toBe(403);
    expect(nonAdminHead.body).toBeNull();

    const invalidHead = await HEAD(
      makeRequest("/api/v1/admin/agent-runtime/events?afterId=0", { method: "HEAD" }),
    );
    expect(invalidHead.status).toBe(422);
    expect(invalidHead.body).toBeNull();
    expect(mocks.listRuntimeEventsForActiveSession).not.toHaveBeenCalled();
  });

  it("handles pre-aborted GET and abort during authorizeAgentAdmin without polling", async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    const preReq = makeRequest(undefined, { signal: preAborted.signal });
    const preRes = await GET(preReq);
    expect(preRes.status).toBe(200);
    expect(preRes.body).not.toBeNull();
    expect(await preRes.body!.getReader().read()).toEqual({ done: true, value: undefined });
    expect(mocks.listRuntimeEventsForActiveSession).not.toHaveBeenCalled();
    expect(getEventListeners(preReq.signal, "abort")).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);

    const authAbort = new AbortController();
    mocks.authorizeAgentAdmin.mockImplementationOnce(async () => {
      authAbort.abort();
    });
    const duringReq = makeRequest(undefined, { signal: authAbort.signal });
    const duringRes = await GET(duringReq);
    expect(duringRes.status).toBe(200);
    expect(duringRes.body).not.toBeNull();
    expect(await duringRes.body!.getReader().read()).toEqual({ done: true, value: undefined });
    expect(mocks.listRuntimeEventsForActiveSession).not.toHaveBeenCalled();
    expect(getEventListeners(duringReq.signal, "abort")).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("validates afterId and Last-Event-ID strictly via listRuntimeEventsForActiveSession and matches OpenAPI RuntimeEventCursor", async () => {
    const openapi = readFileSync(path.resolve(process.cwd(), "docs/openapi.yaml"), "utf8");
    const match = openapi.match(/RuntimeEventCursor:\s[\s\S]*?pattern:\s*"([^"]+)"/u);
    expect(match).not.toBeNull();
    const cursorRegex = new RegExp(match![1]!);

    const precedenceRes = await GET(
      makeRequest("/api/v1/admin/agent-runtime/events?poll=1&afterId=42", {
        headers: { "last-event-id": "10" },
      }),
    );
    expect(precedenceRes.status).toBe(200);
    expect(mocks.listRuntimeEventsForActiveSession).toHaveBeenLastCalledWith(expect.anything(), {
      rawSessionToken: "raw-token-1",
      expectedSessionId: "session-1",
      expectedUserId: "user-admin-1",
      requestId: expect.any(String),
      afterId: 42n,
      take: 50,
      includeTechnical: false,
    });

    const fallbackRes = await GET(
      makeRequest("/api/v1/admin/agent-runtime/events?poll=1&afterId=", {
        headers: { "last-event-id": "42" },
      }),
    );
    expect(fallbackRes.status).toBe(200);
    expect(mocks.listRuntimeEventsForActiveSession).toHaveBeenLastCalledWith(expect.anything(), {
      rawSessionToken: "raw-token-1",
      expectedSessionId: "session-1",
      expectedUserId: "user-admin-1",
      requestId: expect.any(String),
      afterId: 42n,
      take: 50,
      includeTechnical: false,
    });

    const maxRes = await GET(
      makeRequest(`/api/v1/admin/agent-runtime/events?poll=1&afterId=${MAX_PG_BIGINT}`),
    );
    expect(maxRes.status).toBe(200);
    expect(mocks.listRuntimeEventsForActiveSession).toHaveBeenLastCalledWith(expect.anything(), {
      rawSessionToken: "raw-token-1",
      expectedSessionId: "session-1",
      expectedUserId: "user-admin-1",
      requestId: expect.any(String),
      afterId: BigInt(MAX_PG_BIGINT),
      take: 50,
      includeTechnical: false,
    });

    const candidates = [
      "",
      "1",
      "42",
      "999999999999999999",
      "1000000000000000000",
      "9223372036854775806",
      MAX_PG_BIGINT,
      "0",
      "00",
      "01",
      "-1",
      "abc",
      " 42",
      "4 2",
      OVER_MAX_PG_BIGINT,
      "9223372036854775810",
      "9223372100000000000",
      "9999999999999999999",
    ];
    for (const candidate of candidates) {
      const expectedQueryStatus = cursorRegex.test(candidate) ? 200 : 422;
      const queryRes = await GET(
        makeRequest(
          `/api/v1/admin/agent-runtime/events?poll=1&afterId=${encodeURIComponent(candidate)}`,
        ),
      );
      expect(queryRes.status, `afterId=${JSON.stringify(candidate)}`).toBe(expectedQueryStatus);
      if (expectedQueryStatus === 422) {
        const body = (await queryRes.json()) as { error: { code: string } };
        expect(body.error.code).toBe("VALIDATION_ERROR");
      }

      // Per Fetch / RFC 9110, Headers trims leading/trailing HTTP OWS on header field values.
      const expectedHeaderStatus = cursorRegex.test(candidate.trim()) ? 200 : 422;
      const headerRes = await GET(
        makeRequest("/api/v1/admin/agent-runtime/events?poll=1", {
          headers: { "last-event-id": candidate },
        }),
      );
      expect(headerRes.status, `Last-Event-ID=${JSON.stringify(candidate)}`).toBe(
        expectedHeaderStatus,
      );
    }

    const headFallbackRes = await HEAD(
      makeRequest("/api/v1/admin/agent-runtime/events?afterId=", {
        method: "HEAD",
        headers: { "last-event-id": "42" },
      }),
    );
    expect(headFallbackRes.status).toBe(200);
    expect(headFallbackRes.body).toBeNull();
  });

  it("wires atomic session check, passes isAborted bound to cancel, and closes on auth errors", async () => {
    const scenarios = [
      {
        name: "revoked session",
        error: new AppError("AUTH_REQUIRED", 401, "Giriş yapın."),
      },
      {
        name: "admin demotion",
        error: new AppError("FORBIDDEN", 403, "Admin yetkisi gerekli."),
      },
    ];

    for (const scenario of scenarios) {
      mocks.listRuntimeEventsForActiveSession.mockReset();
      mocks.listRuntimeEventsForActiveSession
        .mockResolvedValueOnce([{ id: "1", eventType: "FIRST" }])
        .mockRejectedValueOnce(scenario.error);

      const req = makeRequest();
      const res = await GET(req);
      const reader = res.body!.getReader();

      const first = await reader.read();
      expect(first.done, scenario.name).toBe(false);
      expect(decoder.decode(first.value), scenario.name).toContain(`id: 1\ndata: `);
      const firstCallArg = mocks.listRuntimeEventsForActiveSession.mock.calls[0]?.[1] as {
        rawSessionToken: string;
        expectedSessionId: string;
        expectedUserId: string;
        take: number;
        includeTechnical: boolean;
        isAborted: () => boolean;
      };
      expect(firstCallArg.rawSessionToken).toBe("raw-token-1");
      expect(firstCallArg.expectedSessionId).toBe("session-1");
      expect(firstCallArg.expectedUserId).toBe("user-admin-1");
      expect(firstCallArg.take).toBe(50);
      expect(firstCallArg.includeTechnical).toBe(false);
      expect(firstCallArg.isAborted()).toBe(false);

      const secondPromise = reader.read();
      await vi.advanceTimersByTimeAsync(DEFAULT_POLL_INTERVAL_MS);
      const second = await secondPromise;
      expect(second, scenario.name).toEqual({ done: true, value: undefined });
      expect(mocks.listRuntimeEventsForActiveSession, scenario.name).toHaveBeenCalledTimes(2);
      expect(firstCallArg.isAborted(), scenario.name).toBe(true);
      expect(getEventListeners(req.signal, "abort"), scenario.name).toHaveLength(0);
      expect(vi.getTimerCount(), scenario.name).toBe(0);
    }
  });
});
