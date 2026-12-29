import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GET, HEAD } from "@/app/api/v1/admin/agent-runtime/events/route";
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from "@/config/app";
import { sha256 } from "@/lib/security/crypto";
import {
  closeIntegrationDatabase,
  integrationDatabase,
  resetIntegrationDatabase,
} from "./database";

const SSE_CONTENT_TYPE = "text/event-stream; charset=utf-8";
const SSE_CACHE_CONTROL = "private, no-cache, no-store, no-transform";
const decoder = new TextDecoder();

function assertRouteDatabaseIsIntegrationDatabase(): void {
  if (
    !process.env.DATABASE_URL ||
    !process.env.TEST_DATABASE_URL ||
    process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL
  ) {
    throw new Error(
      "Route integration tests require DATABASE_URL and TEST_DATABASE_URL to reference the same test database.",
    );
  }
}

function applicationOrigin(): string {
  return new URL(process.env.APP_URL ?? "http://localhost:3000").origin;
}

function sessionCookie(token: string, csrfToken: string): string {
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${CSRF_COOKIE_NAME}=${encodeURIComponent(csrfToken)}`;
}

async function createUserWithRole(
  username: string,
  role: "ADMIN" | "MODERATOR" | "USER" = "ADMIN",
) {
  return integrationDatabase.user.create({
    data: {
      kind: "HUMAN",
      role,
      status: "ACTIVE",
      email: `${username}@integration.test`,
      emailNormalized: `${username}@integration.test`,
      username,
      usernameNormalized: username,
      displayName: `Test ${username}`,
      passwordHash: "integration-test-password-hash",
      termsVersion: "1.0",
      termsAcceptedAt: new Date(),
    },
  });
}

async function createPersistedSession(userId: string) {
  const token = `session-${randomUUID()}`;
  const csrfToken = `csrf-${randomUUID()}`;
  const session = await integrationDatabase.session.create({
    data: {
      userId,
      tokenHash: sha256(token),
      csrfTokenHash: sha256(csrfToken),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });
  return { ...session, token, csrfToken };
}

async function createEvent(eventType: string, safeMessage: string) {
  return integrationDatabase.agentRuntimeEvent.create({
    data: { eventType, safeMessage, metadata: {} },
    select: { id: true },
  });
}

function makeRequest(
  path: string,
  options: {
    method?: string;
    cookie?: string;
    headers?: Record<string, string>;
    signal?: AbortSignal;
  } = {},
) {
  return new NextRequest(`${applicationOrigin()}${path}`, {
    method: options.method ?? "GET",
    headers: {
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...options.headers,
    },
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

beforeEach(async () => {
  assertRouteDatabaseIsIntegrationDatabase();
  await resetIntegrationDatabase();
});

afterAll(async () => {
  await closeIntegrationDatabase();
});

describe("/api/v1/admin/agent-runtime/events PostgreSQL integration", () => {
  it("handles authorized, unauthenticated, moderator, and invalid HEAD requests without bodies", async () => {
    const admin = await createUserWithRole("events_head_admin", "ADMIN");
    const adminSession = await createPersistedSession(admin.id);
    const moderator = await createUserWithRole("events_head_mod", "MODERATOR");
    const modSession = await createPersistedSession(moderator.id);

    const sseHead = await HEAD(
      makeRequest("/api/v1/admin/agent-runtime/events", {
        method: "HEAD",
        cookie: sessionCookie(adminSession.token, adminSession.csrfToken),
      }),
    );
    expect(sseHead.status).toBe(200);
    expect(sseHead.body).toBeNull();
    expect(sseHead.headers.get("Content-Type")).toBe(SSE_CONTENT_TYPE);
    expect(sseHead.headers.get("Cache-Control")).toBe(SSE_CACHE_CONTROL);

    const pollHead = await HEAD(
      makeRequest("/api/v1/admin/agent-runtime/events?poll=1", {
        method: "HEAD",
        cookie: sessionCookie(adminSession.token, adminSession.csrfToken),
      }),
    );
    expect(pollHead.status).toBe(200);
    expect(pollHead.body).toBeNull();
    expect(pollHead.headers.get("Content-Type")).toBe("application/json");
    expect(pollHead.headers.get("Cache-Control")).toBe("private, no-store");

    const unauthHead = await HEAD(
      makeRequest("/api/v1/admin/agent-runtime/events", { method: "HEAD" }),
    );
    expect(unauthHead.status).toBe(401);
    expect(unauthHead.body).toBeNull();

    const modHead = await HEAD(
      makeRequest("/api/v1/admin/agent-runtime/events", {
        method: "HEAD",
        cookie: sessionCookie(modSession.token, modSession.csrfToken),
      }),
    );
    expect(modHead.status).toBe(403);
    expect(modHead.body).toBeNull();

    const invalidHead = await HEAD(
      makeRequest("/api/v1/admin/agent-runtime/events?afterId=0", {
        method: "HEAD",
        cookie: sessionCookie(adminSession.token, adminSession.csrfToken),
      }),
    );
    expect(invalidHead.status).toBe(422);
    expect(invalidHead.body).toBeNull();
  });

  it("supports unread GET cancel, slow consumer reads, Last-Event-ID reconnect, and rejects afterId=0", async () => {
    const admin = await createUserWithRole("events_reconnect_admin", "ADMIN");
    const saved = await createPersistedSession(admin.id);
    const cookie = sessionCookie(saved.token, saved.csrfToken);
    const firstEvent = await createEvent("test.first", "İlk olay.");

    const unreadController = new AbortController();
    const unreadRes = await GET(
      makeRequest("/api/v1/admin/agent-runtime/events", {
        cookie,
        signal: unreadController.signal,
      }),
    );
    try {
      expect(unreadRes.status).toBe(200);
      expect(unreadRes.headers.get("Content-Type")).toBe(SSE_CONTENT_TYPE);
    } finally {
      unreadController.abort();
      await unreadRes.body?.cancel();
    }

    const streamController = new AbortController();
    const streamRes = await GET(
      makeRequest("/api/v1/admin/agent-runtime/events", {
        cookie,
        signal: streamController.signal,
      }),
    );
    const streamReader = streamRes.body!.getReader();
    try {
      const first = await streamReader.read();
      expect(first.done).toBe(false);
      expect(decoder.decode(first.value)).toContain(`id: ${firstEvent.id}\ndata: `);

      const secondEvent = await createEvent("test.second", "İkinci olay.");
      const second = await streamReader.read();
      expect(second.done).toBe(false);
      expect(decoder.decode(second.value)).toContain(`id: ${secondEvent.id}\ndata: `);

      const reconnectController = new AbortController();
      const reconnectRes = await GET(
        makeRequest("/api/v1/admin/agent-runtime/events", {
          cookie,
          headers: { "last-event-id": firstEvent.id.toString() },
          signal: reconnectController.signal,
        }),
      );
      const reconnectReader = reconnectRes.body!.getReader();
      try {
        const reconnected = await reconnectReader.read();
        const text = decoder.decode(reconnected.value);
        expect(reconnected.done).toBe(false);
        expect(text).toContain(`id: ${secondEvent.id}\ndata: `);
        expect(text).not.toContain(`id: ${firstEvent.id}\ndata: `);
      } finally {
        reconnectController.abort();
        await reconnectReader.cancel();
      }
    } finally {
      streamController.abort();
      await streamReader.cancel();
    }

    const zeroRes = await GET(
      makeRequest("/api/v1/admin/agent-runtime/events?afterId=0", { cookie }),
    );
    expect(zeroRes.status).toBe(422);
    const zeroBody = (await zeroRes.json()) as { error: { code: string } };
    expect(zeroBody.error.code).toBe("VALIDATION_ERROR");
  });

  it("closes stream before leaking new events after session revocation", async () => {
    const admin = await createUserWithRole("events_revoke_admin", "ADMIN");
    const saved = await createPersistedSession(admin.id);
    const firstEvent = await createEvent("test.before_revoke", "İptal öncesi olay.");
    const controller = new AbortController();
    const res = await GET(
      makeRequest("/api/v1/admin/agent-runtime/events", {
        cookie: sessionCookie(saved.token, saved.csrfToken),
        signal: controller.signal,
      }),
    );
    const reader = res.body!.getReader();
    try {
      const first = await reader.read();
      expect(first.done).toBe(false);
      expect(decoder.decode(first.value)).toContain(`id: ${firstEvent.id}\ndata: `);

      await integrationDatabase.session.update({
        where: { id: saved.id },
        data: { revokedAt: new Date() },
      });
      await createEvent("test.after_revoke", "İptal sonrası sızmamalı.");

      const second = await reader.read();
      expect(second).toEqual({ done: true, value: undefined });
    } finally {
      controller.abort();
      await reader.cancel();
    }
  });

  it("closes stream before leaking new events after admin demotion to MODERATOR", async () => {
    const admin = await createUserWithRole("events_demote_admin", "ADMIN");
    const saved = await createPersistedSession(admin.id);
    const firstEvent = await createEvent("test.before_demote", "Yetki düşümü öncesi olay.");
    const controller = new AbortController();
    const res = await GET(
      makeRequest("/api/v1/admin/agent-runtime/events", {
        cookie: sessionCookie(saved.token, saved.csrfToken),
        signal: controller.signal,
      }),
    );
    const reader = res.body!.getReader();
    try {
      const first = await reader.read();
      expect(first.done).toBe(false);
      expect(decoder.decode(first.value)).toContain(`id: ${firstEvent.id}\ndata: `);

      await integrationDatabase.user.update({
        where: { id: admin.id },
        data: { role: "MODERATOR" },
      });
      await createEvent("test.after_demote", "Yetki düşümü sonrası sızmamalı.");

      const second = await reader.read();
      expect(second).toEqual({ done: true, value: undefined });
    } finally {
      controller.abort();
      await reader.cancel();
    }
  });

  it("closes stream before leaking new events after account suspension", async () => {
    const admin = await createUserWithRole("events_suspend_admin", "ADMIN");
    const saved = await createPersistedSession(admin.id);
    const firstEvent = await createEvent("test.before_suspend", "Askı öncesi olay.");
    const controller = new AbortController();
    const res = await GET(
      makeRequest("/api/v1/admin/agent-runtime/events", {
        cookie: sessionCookie(saved.token, saved.csrfToken),
        signal: controller.signal,
      }),
    );
    const reader = res.body!.getReader();
    try {
      const first = await reader.read();
      expect(first.done).toBe(false);
      expect(decoder.decode(first.value)).toContain(`id: ${firstEvent.id}\ndata: `);

      await integrationDatabase.user.update({
        where: { id: admin.id },
        data: { status: "SUSPENDED" },
      });
      await createEvent("test.after_suspend", "Askı sonrası sızmamalı.");

      const second = await reader.read();
      expect(second).toEqual({ done: true, value: undefined });
    } finally {
      controller.abort();
      await reader.cancel();
    }
  });

  it("closes stream before leaking new events when session is revoked while waiting on the admin lock", async () => {
    const admin = await createUserWithRole("events_lock_race_admin", "ADMIN");
    const saved = await createPersistedSession(admin.id);
    const firstEvent = await createEvent("test.before_lock_race", "Yarış öncesi olay.");
    const controller = new AbortController();
    const res = await GET(
      makeRequest("/api/v1/admin/agent-runtime/events", {
        cookie: sessionCookie(saved.token, saved.csrfToken),
        signal: controller.signal,
      }),
    );
    const reader = res.body!.getReader();
    try {
      const first = await reader.read();
      expect(first.done).toBe(false);
      expect(decoder.decode(first.value)).toContain(`id: ${firstEvent.id}\ndata: `);

      let releaseLock!: () => void;
      let resolveAcquired!: () => void;
      let rejectAcquired!: (error: unknown) => void;
      const releaseSignal = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      const acquired = new Promise<void>((resolve, reject) => {
        resolveAcquired = resolve;
        rejectAcquired = reject;
      });
      const lockKey = `user-state:${admin.id}`;
      const lockTransaction = integrationDatabase.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
          resolveAcquired();
          await releaseSignal;
        },
        { timeout: 15_000 },
      );
      void lockTransaction.catch(rejectAcquired);

      let released = false;
      const release = async () => {
        if (!released) {
          released = true;
          releaseLock();
        }
        await lockTransaction;
      };

      try {
        await acquired;
        const secondRead = reader.read();

        const deadline = Date.now() + 5_000;
        let sawWaitingLock = false;
        while (Date.now() < deadline) {
          const rows = await integrationDatabase.$queryRaw<Array<{ waiting: number }>>`
            SELECT count(*)::integer AS waiting
            FROM pg_locks
            WHERE locktype = 'advisory' AND NOT granted AND mode = 'ShareLock'
          `;
          if ((rows[0]?.waiting ?? 0) > 0) {
            sawWaitingLock = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        expect(sawWaitingLock).toBe(true);

        await integrationDatabase.session.update({
          where: { id: saved.id },
          data: { revokedAt: new Date() },
        });
        await createEvent("test.after_lock_race", "yarış sonrası sızmamalı");

        await release();
        const second = await secondRead;
        expect(second).toEqual({ done: true, value: undefined });
      } finally {
        await release();
      }
    } finally {
      controller.abort();
      await reader.cancel();
    }
  }, 20_000);

  it("returns 401 on JSON poll=1 when session is revoked while waiting on the admin lock", async () => {
    const admin = await createUserWithRole("events_poll_race_admin", "ADMIN");
    const saved = await createPersistedSession(admin.id);
    await createEvent("test.poll_before_race", "Poll yarış öncesi olay.");

    let releaseLock!: () => void;
    let resolveAcquired!: () => void;
    let rejectAcquired!: (error: unknown) => void;
    const releaseSignal = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const acquired = new Promise<void>((resolve, reject) => {
      resolveAcquired = resolve;
      rejectAcquired = reject;
    });
    const lockKey = `user-state:${admin.id}`;
    const lockTransaction = integrationDatabase.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
        resolveAcquired();
        await releaseSignal;
      },
      { timeout: 15_000 },
    );
    void lockTransaction.catch(rejectAcquired);

    let released = false;
    const release = async () => {
      if (!released) {
        released = true;
        releaseLock();
      }
      await lockTransaction;
    };

    try {
      await acquired;
      const pollPromise = GET(
        makeRequest("/api/v1/admin/agent-runtime/events?poll=1", {
          cookie: sessionCookie(saved.token, saved.csrfToken),
        }),
      );

      const deadline = Date.now() + 5_000;
      let sawWaitingLock = false;
      while (Date.now() < deadline) {
        const rows = await integrationDatabase.$queryRaw<Array<{ waiting: number }>>`
          SELECT count(*)::integer AS waiting
          FROM pg_locks
          WHERE locktype = 'advisory' AND NOT granted AND mode = 'ShareLock'
        `;
        if ((rows[0]?.waiting ?? 0) > 0) {
          sawWaitingLock = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(sawWaitingLock).toBe(true);

      await integrationDatabase.session.update({
        where: { id: saved.id },
        data: { revokedAt: new Date() },
      });
      await createEvent("test.poll_after_race", "Poll yarış sonrası sızmamalı.");

      await release();
      const pollRes = await pollPromise;
      expect(pollRes.status).toBe(401);
      const body = (await pollRes.json()) as { error: { code: string } };
      expect(body.error.code).toBe("AUTH_REQUIRED");
    } finally {
      await release();
    }
  }, 20_000);

  it("does not update a stale session.lastUsedAt during SSE poll reads", async () => {
    const admin = await createUserWithRole("events_stale_touch_admin", "ADMIN");
    const saved = await createPersistedSession(admin.id);
    const firstEvent = await createEvent("test.stale_first", "İlk olay.");
    const controller = new AbortController();
    const res = await GET(
      makeRequest("/api/v1/admin/agent-runtime/events", {
        cookie: sessionCookie(saved.token, saved.csrfToken),
        signal: controller.signal,
      }),
    );
    const reader = res.body!.getReader();
    try {
      const first = await reader.read();
      expect(first.done).toBe(false);
      expect(decoder.decode(first.value)).toContain(`id: ${firstEvent.id}\ndata: `);

      const staleLastUsedAt = new Date(Date.now() - 60 * 60 * 1000);
      await integrationDatabase.session.update({
        where: { id: saved.id },
        data: { lastUsedAt: staleLastUsedAt },
      });
      const secondEvent = await createEvent("test.stale_second", "İkinci olay.");

      const second = await reader.read();
      expect(second.done).toBe(false);
      expect(decoder.decode(second.value)).toContain(`id: ${secondEvent.id}\ndata: `);

      const reloaded = await integrationDatabase.session.findUniqueOrThrow({
        where: { id: saved.id },
        select: { lastUsedAt: true },
      });
      expect(reloaded.lastUsedAt.getTime()).toBe(staleLastUsedAt.getTime());
    } finally {
      controller.abort();
      await reader.cancel();
    }
  });
});
