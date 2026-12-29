import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseClient } from "@/lib/db/types";
import { AppError } from "@/lib/http/errors";
import {
  DEFAULT_POLL_INTERVAL_MS,
  createAdminRuntimeEventsStream,
} from "@/lib/http/runtime-events-stream";
import { sha256 } from "@/lib/security/crypto";
import { listRuntimeEventsForActiveSession } from "@/modules/agents/application/runtime-events-stream";

vi.mock("@/config/env", () => ({
  getEnvironment: () => ({ SESSION_TTL_DAYS: 30 }),
}));

interface FakeUser {
  id: string;
  kind: "HUMAN" | "AGENT";
  role: "USER" | "MODERATOR" | "ADMIN";
  status: "ACTIVE" | "SUSPENDED" | "DEACTIVATED";
  email: string;
  emailNormalized: string;
  username: string;
  usernameNormalized: string;
  displayName: string;
  bio: string | null;
  passwordHash: string;
  loginDisabled: boolean;
  writerApproved: boolean;
  termsVersion: string;
  termsAcceptedAt: Date;
  createdAt: Date;
  updatedAt: Date;
  lastSeenAt: Date | null;
  deactivatedAt: Date | null;
}

interface FakeSession {
  id: string;
  userId: string;
  tokenHash: string;
  csrfTokenHash: string;
  csrfPreviousTokenHash: string | null;
  csrfPreviousTokenExpiresAt: Date | null;
  userAgent: string | null;
  ipHash: string | null;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

interface FakeEvent {
  id: bigint;
  agentProfileId: string | null;
  runId: string | null;
  eventType: string;
  safeMessage: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
  agentProfile: null;
}

const RAW_TOKEN = "raw-admin-session-token";
const TOKEN_HASH = sha256(RAW_TOKEN);
const decoder = new TextDecoder();

function createInMemoryDatabase(options?: {
  expiresAt?: Date;
  onExecuteRaw?: () => Promise<void> | void;
  onSessionFindUnique?: (callIndex: number) => Promise<void> | void;
  onUserFindUnique?: () => Promise<void> | void;
  onEventFindMany?: () => Promise<void> | void;
}) {
  const now = new Date();
  const user: FakeUser = {
    id: "admin-1",
    kind: "HUMAN",
    role: "ADMIN",
    status: "ACTIVE",
    email: "admin@test.local",
    emailNormalized: "admin@test.local",
    username: "admin",
    usernameNormalized: "admin",
    displayName: "Admin",
    bio: null,
    passwordHash: "hash",
    loginDisabled: false,
    writerApproved: true,
    termsVersion: "1.0",
    termsAcceptedAt: now,
    createdAt: now,
    updatedAt: now,
    lastSeenAt: now,
    deactivatedAt: null,
  };
  const session: FakeSession = {
    id: "session-1",
    userId: user.id,
    tokenHash: TOKEN_HASH,
    csrfTokenHash: "csrf-hash",
    csrfPreviousTokenHash: null,
    csrfPreviousTokenExpiresAt: null,
    userAgent: "browser",
    ipHash: null,
    createdAt: now,
    // Deliberately 60 minutes stale so any accidental touchSession would trigger a write.
    lastUsedAt: new Date(now.getTime() - 60 * 60 * 1000),
    expiresAt: options?.expiresAt ?? new Date(now.getTime() + 60 * 60 * 1000),
    revokedAt: null,
  };
  const events: FakeEvent[] = [
    {
      id: 1n,
      agentProfileId: null,
      runId: null,
      eventType: "test.first",
      safeMessage: "First",
      metadata: {},
      createdAt: now,
      agentProfile: null,
    },
  ];
  const counts = {
    transactions: 0,
    sessionFindUnique: 0,
    sessionUpdate: 0,
    executeRaw: 0,
    userFindUnique: 0,
    eventFindMany: 0,
  };

  const transaction = {
    session: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) => {
        counts.sessionFindUnique += 1;
        await options?.onSessionFindUnique?.(counts.sessionFindUnique);
        if (where.tokenHash !== session.tokenHash) return null;
        return { ...session, user: { ...user } };
      },
      update: async ({ data }: { data: { lastUsedAt?: Date; expiresAt?: Date } }) => {
        counts.sessionUpdate += 1;
        if (data.lastUsedAt) session.lastUsedAt = data.lastUsedAt;
        if (data.expiresAt) session.expiresAt = data.expiresAt;
        return { ...session };
      },
    },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        counts.userFindUnique += 1;
        await options?.onUserFindUnique?.();
        if (where.id !== user.id) return null;
        return { id: user.id, kind: user.kind, role: user.role, status: user.status };
      },
    },
    agentRuntimeEvent: {
      findMany: async ({
        where,
        orderBy,
        take,
      }: {
        where?: { id?: { gt?: bigint; lt?: bigint }; eventType?: { not?: string } };
        orderBy: { id: "asc" | "desc" };
        take: number;
      }) => {
        counts.eventFindMany += 1;
        await options?.onEventFindMany?.();
        let rows = events.slice();
        if (where?.id?.gt !== undefined) rows = rows.filter((row) => row.id > where.id!.gt!);
        if (where?.id?.lt !== undefined) rows = rows.filter((row) => row.id < where.id!.lt!);
        if (where?.eventType?.not) {
          rows = rows.filter((row) => row.eventType !== where.eventType!.not);
        }
        rows.sort((a, b) =>
          orderBy.id === "asc"
            ? a.id < b.id
              ? -1
              : a.id > b.id
                ? 1
                : 0
            : a.id > b.id
              ? -1
              : a.id < b.id
                ? 1
                : 0,
        );
        return rows.slice(0, take).map((row) => ({ ...row }));
      },
    },
    $executeRaw: async () => {
      counts.executeRaw += 1;
      await options?.onExecuteRaw?.();
      return 0;
    },
  };

  const client = {
    $transaction: async <T>(work: (tx: typeof transaction) => Promise<T>) => {
      counts.transactions += 1;
      return work(transaction);
    },
  } as unknown as DatabaseClient;

  return {
    client,
    user,
    session,
    events,
    counts,
    pushEvent: (id: bigint, eventType = "test.next") => {
      events.push({
        id,
        agentProfileId: null,
        runId: null,
        eventType,
        safeMessage: `Event ${id.toString()}`,
        metadata: {},
        createdAt: new Date(),
        agentProfile: null,
      });
    },
  };
}

describe("listRuntimeEventsForActiveSession read-only atomic authorization", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T04:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("never calls touchSession even when lastUsedAt is 60 minutes stale", async () => {
    const db = createInMemoryDatabase();
    const initialLastUsedAt = db.session.lastUsedAt;
    const events = await listRuntimeEventsForActiveSession(db.client, {
      rawSessionToken: RAW_TOKEN,
      expectedSessionId: db.session.id,
      expectedUserId: db.user.id,
      requestId: "req-no-touch",
      take: 50,
    });
    expect(events).toHaveLength(1);
    expect(db.counts.sessionUpdate).toBe(0);
    expect(db.session.lastUsedAt).toBe(initialLastUsedAt);
  });

  it("rejects with 401 and leaks no events when session is revoked while waiting on admin lock", async () => {
    const db = createInMemoryDatabase({
      onExecuteRaw: () => {
        db.session.revokedAt = new Date();
        db.pushEvent(2n, "test.after_revoke");
      },
    });

    await expect(
      listRuntimeEventsForActiveSession(db.client, {
        rawSessionToken: RAW_TOKEN,
        expectedSessionId: db.session.id,
        expectedUserId: db.user.id,
        requestId: "req-revoke",
        take: 50,
      }),
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED", status: 401 });
    expect(db.counts.transactions).toBe(1);
    expect(db.counts.sessionFindUnique).toBe(2);
    expect(db.counts.sessionUpdate).toBe(0);

    const stream = createAdminRuntimeEventsStream({
      signal: new AbortController().signal,
      fetchEvents: (cursor, signal) =>
        listRuntimeEventsForActiveSession(db.client, {
          rawSessionToken: RAW_TOKEN,
          expectedSessionId: db.session.id,
          expectedUserId: db.user.id,
          requestId: "req-revoke-stream",
          ...(cursor !== undefined ? { afterId: cursor } : {}),
          take: 50,
          isAborted: () => signal.aborted,
        }),
    });
    const reader = stream.getReader();
    expect(await reader.read()).toEqual({ done: true, value: undefined });
    expect(db.counts.sessionUpdate).toBe(0);
  });

  it("rejects with 401 and leaks no events when session expires while waiting on admin lock", async () => {
    const db = createInMemoryDatabase({
      expiresAt: new Date(Date.now() + 50),
      onExecuteRaw: () => {
        vi.setSystemTime(new Date(Date.now() + 100));
        db.pushEvent(2n, "test.after_expiry");
      },
    });

    await expect(
      listRuntimeEventsForActiveSession(db.client, {
        rawSessionToken: RAW_TOKEN,
        expectedSessionId: db.session.id,
        expectedUserId: db.user.id,
        requestId: "req-expiry-poll",
        take: 50,
      }),
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED", status: 401 });
    expect(db.counts.transactions).toBe(1);
    expect(db.counts.sessionFindUnique).toBe(2);
    expect(db.counts.eventFindMany).toBe(1);
    expect(db.counts.sessionUpdate).toBe(0);

    // Also verify stream closes cleanly on expiry race.
    const streamDb = createInMemoryDatabase({
      expiresAt: new Date(Date.now() + 50),
      onExecuteRaw: () => {
        vi.setSystemTime(new Date(Date.now() + 100));
        streamDb.pushEvent(2n, "test.after_expiry_stream");
      },
    });
    const stream = createAdminRuntimeEventsStream({
      signal: new AbortController().signal,
      fetchEvents: (cursor, signal) =>
        listRuntimeEventsForActiveSession(streamDb.client, {
          rawSessionToken: RAW_TOKEN,
          expectedSessionId: streamDb.session.id,
          expectedUserId: streamDb.user.id,
          requestId: "req-expiry-stream",
          ...(cursor !== undefined ? { afterId: cursor } : {}),
          take: 50,
          isAborted: () => signal.aborted,
        }),
    });
    const reader = stream.getReader();
    expect(await reader.read()).toEqual({ done: true, value: undefined });
    expect(streamDb.counts.sessionUpdate).toBe(0);
  });

  it("rejects with 403 and leaks no events when role or status changes mid-poll", async () => {
    for (const mutate of [
      (user: FakeUser) => {
        user.role = "MODERATOR";
      },
      (user: FakeUser) => {
        user.status = "SUSPENDED";
      },
    ]) {
      const db = createInMemoryDatabase({
        onEventFindMany: () => {
          mutate(db.user);
          db.pushEvent(2n, "test.after_role_change");
        },
      });

      const error = await listRuntimeEventsForActiveSession(db.client, {
        rawSessionToken: RAW_TOKEN,
        expectedSessionId: db.session.id,
        expectedUserId: db.user.id,
        requestId: "req-role-race",
        take: 50,
      }).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(AppError);
      expect(error).toMatchObject({ code: "FORBIDDEN", status: 403 });
      expect(db.counts.transactions).toBe(1);
      expect(db.counts.sessionFindUnique).toBe(2);
      expect(db.counts.sessionUpdate).toBe(0);
    }
  });

  it("stops before subsequent queries when cancelled or aborted at every await boundary", async () => {
    const stages = [
      {
        stage: "initialSession",
        expected: { sessionFindUnique: 1, executeRaw: 0, userFindUnique: 0, eventFindMany: 0 },
      },
      {
        stage: "lock",
        expected: { sessionFindUnique: 1, executeRaw: 1, userFindUnique: 0, eventFindMany: 0 },
      },
      {
        stage: "principal",
        expected: { sessionFindUnique: 1, executeRaw: 1, userFindUnique: 1, eventFindMany: 0 },
      },
      {
        stage: "events",
        expected: { sessionFindUnique: 1, executeRaw: 1, userFindUnique: 1, eventFindMany: 1 },
      },
    ] as const;

    for (const mode of ["cancel", "abort"] as const) {
      for (const spec of stages) {
        let release!: () => void;
        const pause = new Promise<void>((resolve) => {
          release = resolve;
        });
        let reached!: () => void;
        const entered = new Promise<void>((resolve) => {
          reached = resolve;
        });

        const db = createInMemoryDatabase({
          onSessionFindUnique: async (callIndex) => {
            if (spec.stage === "initialSession" && callIndex === 1) {
              reached();
              await pause;
            }
          },
          onExecuteRaw: async () => {
            if (spec.stage === "lock") {
              reached();
              await pause;
            }
          },
          onUserFindUnique: async () => {
            if (spec.stage === "principal") {
              reached();
              await pause;
            }
          },
          onEventFindMany: async () => {
            if (spec.stage === "events") {
              reached();
              await pause;
            }
          },
        });

        let activeFetch: Promise<readonly { id: string }[]> | undefined;
        const controller = new AbortController();
        const stream = createAdminRuntimeEventsStream({
          signal: controller.signal,
          fetchEvents: (cursor, signal) => {
            activeFetch = listRuntimeEventsForActiveSession(db.client, {
              rawSessionToken: RAW_TOKEN,
              expectedSessionId: db.session.id,
              expectedUserId: db.user.id,
              requestId: `req-${mode}-${spec.stage}`,
              ...(cursor !== undefined ? { afterId: cursor } : {}),
              take: 50,
              isAborted: () => signal.aborted,
            });
            return activeFetch;
          },
        });
        const reader = stream.getReader();

        const readPromise = reader.read();
        await entered;

        if (mode === "cancel") {
          await reader.cancel();
        } else {
          controller.abort();
        }
        release();

        expect(activeFetch, `${mode}:${spec.stage}`).toBeDefined();
        await activeFetch;
        expect(await readPromise, `${mode}:${spec.stage}`).toEqual({
          done: true,
          value: undefined,
        });
        expect(db.counts.sessionFindUnique, `${mode}:${spec.stage}`).toBe(
          spec.expected.sessionFindUnique,
        );
        expect(db.counts.executeRaw, `${mode}:${spec.stage}`).toBe(spec.expected.executeRaw);
        expect(db.counts.userFindUnique, `${mode}:${spec.stage}`).toBe(
          spec.expected.userFindUnique,
        );
        expect(db.counts.eventFindMany, `${mode}:${spec.stage}`).toBe(spec.expected.eventFindMany);
        expect(db.counts.sessionUpdate, `${mode}:${spec.stage}`).toBe(0);
      }
    }
  });

  it("uses exactly one read-only transaction per paced poll when draining a 5-event backlog with limit=1", async () => {
    const db = createInMemoryDatabase();
    db.pushEvent(2n);
    db.pushEvent(3n);
    db.pushEvent(4n);
    db.pushEvent(5n);
    db.pushEvent(6n);

    const controller = new AbortController();
    const stream = createAdminRuntimeEventsStream({
      signal: controller.signal,
      initialCursor: 1n,
      fetchEvents: (cursor, signal) =>
        listRuntimeEventsForActiveSession(db.client, {
          rawSessionToken: RAW_TOKEN,
          expectedSessionId: db.session.id,
          expectedUserId: db.user.id,
          requestId: "req-backlog",
          ...(cursor !== undefined ? { afterId: cursor } : {}),
          take: 1,
          isAborted: () => signal.aborted,
        }),
    });
    const reader = stream.getReader();

    const first = await reader.read();
    expect(decoder.decode(first.value)).toContain("id: 2\n");
    expect(db.counts.transactions).toBe(1);
    expect(db.counts.sessionUpdate).toBe(0);

    for (let step = 2; step <= 5; step += 1) {
      const pending = reader.read();
      await vi.advanceTimersByTimeAsync(DEFAULT_POLL_INTERVAL_MS - 1);
      expect(db.counts.transactions).toBe(step - 1);

      await vi.advanceTimersByTimeAsync(1);
      const next = await pending;
      expect(decoder.decode(next.value)).toContain(`id: ${step + 1}\n`);
      expect(db.counts.transactions).toBe(step);
      expect(db.counts.sessionUpdate).toBe(0);
    }

    await reader.cancel();
  });
});
