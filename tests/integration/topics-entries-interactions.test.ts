import { randomUUID } from "node:crypto";
import { hash } from "@node-rs/argon2";
import { Prisma } from "@prisma/client";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { GET as selfResponse } from "@/app/api/v1/me/route";
import { GET as ownTrashResponse } from "@/app/api/v1/me/trash/route";
import { GET as moderatorUsers } from "@/app/api/v1/moderation/users/route";
import { GET as listTopicEntriesRoute } from "@/app/api/v1/topics/[topicId]/entries/route";
import { GET as suggestions } from "@/app/api/v1/search/suggest/route";
import { GET as runtimeEvents } from "@/app/api/v1/admin/agent-runtime/events/route";
import { GET as moderationReportsResponse } from "@/app/api/v1/moderation/reports/route";
import { GET as moderationAuditResponse } from "@/app/api/v1/moderation/audit/route";
import { GET as moderationReportResponse } from "@/app/api/v1/moderation/reports/[reportId]/route";
import { GET as getHealth } from "@/app/api/health/route";
import { GET as getReady } from "@/app/api/ready/route";
import { GET as getSessionResponse } from "@/app/api/v1/auth/session/route";
import { GET as getDashboardResponse } from "@/app/api/v1/moderation/dashboard/route";
import { POST as moveEntryResponse } from "@/app/api/v1/moderation/entries/[entryId]/move/route";
import { GET as getEntryRoute } from "@/app/api/v1/entries/[entryId]/route";
import { GET as getBookmarksRoute } from "@/app/api/v1/me/bookmarks/route";
import { GET as getUserBlockStateRoute } from "@/app/api/v1/me/blocks/[userId]/route";
import { GET as getVotesRoute } from "@/app/api/v1/me/votes/route";
import { GET as getUserRoute } from "@/app/api/v1/users/[username]/route";
import { PUT as putVoteResponse } from "@/app/api/v1/entries/[entryId]/vote/route";
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from "@/config/app";
import { tokenizeEntryBody } from "@/modules/entries/domain/renderer";
import { parseUnopenedTopicSegment } from "@/lib/routing/public-urls";
import { sha256 } from "@/lib/security/crypto";
import type { ActorContext } from "@/modules/auth/domain/actor";
import {
  changeEmail,
  changePassword,
  deactivateAccount,
  updateProfile,
} from "@/modules/auth/application/accounts";
import { loginHuman, registerHuman } from "@/modules/auth/application/authenticate";
import {
  activeSessions,
  authenticateSession,
  endOwnedSession,
  endOtherSessions,
  endSession,
  requireSession,
  rotateCsrfToken,
} from "@/modules/auth/application/sessions";
import { hashPassword } from "@/modules/auth/domain/password";
import { registrationSchema } from "@/modules/auth/validation/schemas";
import { getDebe, getRandomTopic, getTopicFeed } from "@/modules/feeds/application/feeds";
import { calculateTrendScore } from "@/modules/feeds/domain/trending";
import {
  createEntry,
  deleteEntry,
  editEntry,
  getEntry,
  getEntryByPublicId,
  getEntryReferenceIndex,
  getTopicEntries,
} from "@/modules/entries/application/entries";
import {
  deleteBlock,
  deleteBookmark,
  deleteFollow,
  getBlockStateSnapshot,
  getBlockedAuthorState,
  getBlocks,
  getBookmarks,
  getVotes,
  putBlock,
  putBookmark,
  putFollow,
  removeVote,
  setVote,
} from "@/modules/interactions/application/interactions";
import {
  isSnapshotStrictlyNewer,
  isXidVisibleInSnapshot,
  parsePgSnapshot,
  parsePgXid,
} from "@/lib/client/author-block-sync";
import { executeIdempotently } from "@/modules/idempotency/application/idempotency";
import {
  createTopicWithFirstEntry,
  getSitemapTopicCount,
  getSitemapTopics,
  getTopic,
  getTopicByPublicId,
} from "@/modules/topics/application/topics";
import { normalizeTopicTitle } from "@/modules/topics/domain/normalization";
import {
  getDensestIndexableTopics,
  getTopicDirectoryPage,
  getTopicSnippetSource,
  resolveCanonicalTopicProposal,
} from "@/modules/topics";
import { getEntryTopicPage } from "@/modules/entries/application/entries";
import { resolveContactMessage, submitContactMessage } from "@/modules/contact/application/contact";
import { resolveUnopenedTopicRoute } from "@/modules/topics/application/topics";
import { listTopicEntries } from "@/modules/entries/repository/entries";
import {
  compactModerationTopicFilterQuery,
  compactModerationUserFilterQuery,
  compactSeedFilterQuery,
} from "@/modules/search/domain/normalization";
import { lockTopicState } from "@/modules/topics/repository/topics";
import { searchAll } from "@/modules/search/application/search";
import { buildSearchQuery } from "@/modules/search/repository/search";
import {
  getEntryIndexingDecision,
  getSitemapEntries,
  getSyndicationEntries,
} from "@/modules/indexing";
import { getPublicProfile } from "@/modules/users/application/profiles";
import {
  approveUserWriter,
  mergeTopic,
  moveEntry,
  renameTopic,
  setEntryVisibility,
  setModeratorRole,
  setTopicVisibility,
  setUserSuspension,
} from "@/modules/moderation/application/actions";
import {
  removeAgentTopicWriteLock,
  setAgentTopicWriteLock,
} from "@/modules/moderation/application/agent-content";
import { authorizeModerationCommand } from "@/modules/moderation/application/authorization";
import {
  decideEntryAppeal,
  decideEntryRevival,
  listAppealQueue,
  listOwnEntryTrash,
  listRevivalQueue,
  requestEntryRevival,
  submitEntryAppeal,
} from "@/modules/moderation/application/trash-appeal";
import {
  createReport,
  decideReport,
  getModerationReport,
  getModerationReportDetail,
  getModerationReportQueue,
  getModerationReports,
} from "@/modules/moderation/application/reports";
import {
  setUserModerationCapability,
  userHasModerationCapability,
} from "@/modules/moderation/application/capabilities";
import {
  getCanonicalSeedEntries,
  setCanonicalSeedEntrySuppression,
} from "@/modules/moderation/application/seed-visibility";
import {
  getAuditLogs,
  getModerationDashboard,
  getModerationTopics,
  getModerationUsers,
} from "@/modules/moderation/application/queries";
import { evaluateReportDetailActions } from "@/modules/moderation/domain/constitutional-moderation";
import { enforceRateLimit } from "@/modules/rate-limit/application/rate-limit";
import {
  closeIntegrationDatabase,
  integrationDatabase,
  resetIntegrationDatabase,
} from "./database";

const passwordHash = "integration-test-password-hash";

async function createUser(username: string) {
  return integrationDatabase.user.create({
    data: {
      kind: "HUMAN",
      role: "USER",
      status: "ACTIVE",
      email: `${username}@integration.test`,
      emailNormalized: `${username}@integration.test`,
      username,
      usernameNormalized: username,
      displayName: `Test ${username}`,
      passwordHash,
      termsVersion: "1.0",
      termsAcceptedAt: new Date(),
    },
  });
}

function actor(userId: string): ActorContext {
  return {
    actorId: userId,
    actorKind: "HUMAN",
    actorRole: "USER",
    requestId: randomUUID(),
    origin: "API",
  };
}

async function grantGammazCapability(userId: string, grantedById = userId) {
  return integrationDatabase.userModerationCapability.create({
    data: { userId, grantedById, capability: "GAMMAZ" },
  });
}

async function grantReviewCapability(
  userId: string,
  capability: "FORMAT_MODERATOR" | "LEGAL_REVIEWER" | "APPEAL_DECIDER",
  grantedById = userId,
) {
  return integrationDatabase.userModerationCapability.create({
    data: { userId, grantedById, capability },
  });
}

async function createTopic(
  userId: string,
  title = "Gerçek PostgreSQL başlığı",
  entryBody = "İlk entry transaction içinde oluşturulan yeterince uzun bir metindir.",
) {
  return createTopicWithFirstEntry(integrationDatabase, actor(userId), { title, entryBody });
}

// İnce başlık eşiğini (G4: tek entry, 40 kelimeden kısa) aşan gövde; sitemap testleri için.
const SUBSTANTIAL_ENTRY_BODY =
  "Bu uzun entry ince başlık eşiğini aşmak için yazıldı ve başlığın tanımını, bir örneğini, küçük bir karşılaştırmasını ve okura neden ilginç gelebileceğini ayrı ayrı anlatıyor; böylece kırk kelimeyi rahatça geçen, tek başına okunabilen ve arama sonucunda gösterilmeye değer bir metin olarak indekslenebiliyor.";

async function holdUserWriteLock(): Promise<{ release: () => Promise<void> }> {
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
  const transaction = integrationDatabase.$transaction(
    async (client) => {
      await client.$executeRaw`LOCK TABLE "users" IN SHARE MODE`;
      resolveAcquired();
      await releaseSignal;
    },
    { timeout: 15_000 },
  );
  void transaction.catch(rejectAcquired);
  await acquired;

  let released = false;
  return {
    release: async () => {
      if (!released) {
        released = true;
        releaseLock();
      }
      await transaction;
    },
  };
}

async function waitForBlockedUserWrites(expectedCount: number): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const [activity] = await integrationDatabase.$queryRaw<Array<{ blockedCount: number }>>`
      SELECT count(*)::integer AS "blockedCount"
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND wait_event_type = 'Lock'
        AND (
          query ILIKE '%INSERT INTO%users%'
          OR query ILIKE '%UPDATE%users%'
        )
    `;
    if ((activity?.blockedCount ?? 0) >= expectedCount) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Expected ${expectedCount} user writes to wait on the table lock.`);
}

async function waitForBlockedReportUpdates(expectedCount: number): Promise<void> {
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    const [activity] = await integrationDatabase.$queryRaw<Array<{ blockedCount: number }>>`
      SELECT count(*)::integer AS "blockedCount"
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND wait_event_type = 'Lock'
        AND query ILIKE '%FROM%reports%'
        AND query ILIKE '%FOR UPDATE%'
    `;
    if ((activity?.blockedCount ?? 0) >= expectedCount) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Expected ${expectedCount} report updates to wait on the row lock.`);
}

async function holdUserRowLock(userId: string): Promise<{ release: () => Promise<void> }> {
  let releaseRow!: () => void;
  let resolveAcquired!: () => void;
  let rejectAcquired!: (error: unknown) => void;
  const releaseSignal = new Promise<void>((resolve) => {
    releaseRow = resolve;
  });
  const acquired = new Promise<void>((resolve, reject) => {
    resolveAcquired = resolve;
    rejectAcquired = reject;
  });
  const transaction = integrationDatabase.$transaction(
    async (client) => {
      await client.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "users"
        WHERE "id" = ${userId}::uuid
        FOR UPDATE
      `;
      resolveAcquired();
      await releaseSignal;
    },
    { timeout: 10_000 },
  );
  void transaction.catch(rejectAcquired);
  await acquired;

  let released = false;
  return {
    release: async () => {
      if (!released) {
        released = true;
        releaseRow();
      }
      await transaction;
    },
  };
}

async function waitForBlockedUserUpdate(): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const [activity] = await integrationDatabase.$queryRaw<Array<{ blockedCount: number }>>`
      SELECT count(*)::integer AS "blockedCount"
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND wait_event_type = 'Lock'
        AND query ILIKE '%UPDATE%users%'
    `;
    if ((activity?.blockedCount ?? 0) >= 1) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Expected a user-state transition to wait on the user row lock.");
}

async function waitForBlockedUserMutationLock(): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const [activity] = await integrationDatabase.$queryRaw<Array<{ blockedCount: number }>>`
      SELECT count(*)::integer AS "blockedCount"
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND wait_event_type = 'Lock'
        AND query ILIKE '%pg_advisory_xact_lock_shared%'
    `;
    if ((activity?.blockedCount ?? 0) >= 1) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Expected an authenticated mutation to wait on the user-state lock.");
}

async function holdModerationCapabilityRowLock(
  capabilityId: string,
): Promise<{ release: () => Promise<void> }> {
  let releaseRow!: () => void;
  let resolveAcquired!: () => void;
  let rejectAcquired!: (error: unknown) => void;
  const releaseSignal = new Promise<void>((resolve) => {
    releaseRow = resolve;
  });
  const acquired = new Promise<void>((resolve, reject) => {
    resolveAcquired = resolve;
    rejectAcquired = reject;
  });
  const transaction = integrationDatabase.$transaction(
    async (client) => {
      await client.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "user_moderation_capabilities"
        WHERE "id" = ${capabilityId}::uuid
        FOR UPDATE
      `;
      resolveAcquired();
      await releaseSignal;
    },
    { timeout: 10_000 },
  );
  void transaction.catch(rejectAcquired);
  await acquired;

  let released = false;
  return {
    release: async () => {
      if (!released) {
        released = true;
        releaseRow();
      }
      await transaction;
    },
  };
}

async function waitForBlockedCapabilityUpdate(): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const [activity] = await integrationDatabase.$queryRaw<Array<{ blockedCount: number }>>`
      SELECT count(*)::integer AS "blockedCount"
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND wait_event_type = 'Lock'
        AND query ILIKE '%UPDATE%user_moderation_capabilities%'
    `;
    if ((activity?.blockedCount ?? 0) >= 1) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Expected capability revocation to wait on the capability row lock.");
}

async function holdAdvisoryLock(key: string): Promise<{ release: () => Promise<void> }> {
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
  const transaction = integrationDatabase.$transaction(
    async (client) => {
      await client.$executeRaw`
        SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))
      `;
      resolveAcquired();
      await releaseSignal;
    },
    { timeout: 10_000 },
  );
  void transaction.catch(rejectAcquired);
  await acquired;

  let released = false;
  return {
    release: async () => {
      if (!released) {
        released = true;
        releaseLock();
      }
      await transaction;
    },
  };
}

async function waitForBlockedAdvisoryLocks(expectedCount: number): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const [activity] = await integrationDatabase.$queryRaw<Array<{ blockedCount: number }>>`
      SELECT count(*)::integer AS "blockedCount"
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND pid <> pg_backend_pid()
        AND wait_event_type = 'Lock'
        AND query ILIKE '%pg_advisory_xact_lock%'
    `;
    if ((activity?.blockedCount ?? 0) >= expectedCount) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Expected ${expectedCount} content-state operations to wait on advisory locks.`);
}

async function expectExactTopicCounter(topicId: string): Promise<void> {
  const [topic, activeCount, lastActiveEntry] = await Promise.all([
    integrationDatabase.topic.findUniqueOrThrow({ where: { id: topicId } }),
    integrationDatabase.entry.count({ where: { topicId, status: "ACTIVE" } }),
    integrationDatabase.entry.findFirst({
      where: { topicId, status: "ACTIVE" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { createdAt: true },
    }),
  ]);
  expect(topic.entryCount).toBe(activeCount);
  expect(topic.lastEntryAt).toEqual(lastActiveEntry?.createdAt ?? null);
}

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

function applicationOrigin(): string {
  return new URL(process.env.APP_URL ?? "http://localhost:3000").origin;
}

function sessionCookie(token: string, csrfToken?: string): string {
  return [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    ...(csrfToken ? [`${CSRF_COOKIE_NAME}=${encodeURIComponent(csrfToken)}`] : []),
  ].join("; ");
}

beforeEach(async () => {
  await resetIntegrationDatabase();
});

afterAll(async () => {
  await closeIntegrationDatabase();
});

describe("authentication and accounts with PostgreSQL", () => {
  it("liste, hesap ve yetki iptali yanıtları ortak önbelleğe giremez", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const moderator = await createUser("moderator_cache");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    const saved = await createPersistedSession(moderator.id);
    const get = (path: string) =>
      new NextRequest(applicationOrigin() + "/api/v1/" + path, {
        headers: { cookie: sessionCookie(saved.token, saved.csrfToken) },
      });
    const replies = [
      await selfResponse(get("me")),
      await ownTrashResponse(get("me/trash")),
      await moderatorUsers(get("moderation/users")),
      await moderationAuditResponse(get("moderation/audit")),
    ];
    await integrationDatabase.user.update({ where: { id: moderator.id }, data: { role: "USER" } });
    replies.push(await moderatorUsers(get("moderation/users")));
    expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200, 403]);
    expect(replies.map((r) => r.headers.get("Cache-Control"))).toEqual(
      replies.map(() => "private, no-store"),
    );
  });

  it("öneride kayan oturum yenilenince yanıt saklanmaz, sonraki özel yanıt 30 saniye kalabilir", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const user = await createUser("suggest_cache");
    const saved = await createPersistedSession(user.id);
    const get = () =>
      suggestions(
        new NextRequest(applicationOrigin() + "/api/v1/search/suggest?q=izmir", {
          headers: { cookie: sessionCookie(saved.token, saved.csrfToken) },
        }),
      );
    const renewed = await get();
    const ordinary = await get();
    expect([renewed.status, ordinary.status]).toEqual([200, 200]);
    expect([renewed, ordinary].map((r) => r.headers.has("Set-Cookie"))).toEqual([true, false]);
    expect([renewed, ordinary].map((r) => r.headers.get("Vary"))).toEqual(["Cookie", "Cookie"]);
    expect([renewed, ordinary].map((r) => r.headers.get("Cache-Control"))).toEqual([
      "private, no-store",
      "private, max-age=30",
    ]);
  });

  it("yönetici olay akışının dönüşüm yasağı ve saklama yasağı yenilemede de korunur", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const admin = await createUser("admin_stream_cache");
    await integrationDatabase.user.update({ where: { id: admin.id }, data: { role: "ADMIN" } });
    const saved = await createPersistedSession(admin.id);
    const event = await integrationDatabase.agentRuntimeEvent.create({
      data: { eventType: "test.cache", safeMessage: "Akış önbelleği sınaması.", metadata: {} },
      select: { id: true },
    });
    const events = () =>
      runtimeEvents(
        new NextRequest(applicationOrigin() + "/api/v1/admin/agent-runtime/events", {
          headers: { cookie: sessionCookie(saved.token, saved.csrfToken) },
        }),
      );
    for (const renew of [true, false]) {
      const response = await events();
      const reader = response.body?.getReader();
      try {
        expect(response.status).toBe(200);
        expect(response.headers.has("Set-Cookie")).toBe(renew);
        expect(response.headers.get("Content-Type")).toContain("text/event-stream");
        expect(response.headers.get("Cache-Control")).toBe(
          "private, no-cache, no-store, no-transform",
        );
        // İptal, başlamış veritabanı okumasını beklemez. İlk olayı alarak
        // okumanın sonraki testin TRUNCATE işlemiyle çakışmasını önle.
        const first = await reader?.read();
        expect(first?.done).toBe(false);
        expect(new TextDecoder().decode(first?.value)).toContain(`id: ${event.id}\ndata: `);
      } finally {
        await reader?.cancel();
      }
    }
  });

  const registration = (suffix: string) =>
    registrationSchema.parse({
      email: `${suffix}@Integration.Test`,
      username: suffix,
      displayName: `Test ${suffix}`,
      password: "IntegrationPassword123!",
      passwordConfirmation: "IntegrationPassword123!",
      termsAccepted: true,
    });

  it("registers a human and rejects case-insensitive email and username conflicts", async () => {
    const input = registration("register_writer");
    const registered = await registerHuman(
      integrationDatabase,
      { ...input, role: "ADMIN", kind: "AGENT" } as typeof input,
      { userAgent: "integration-browser", ip: "203.0.113.10" },
      randomUUID(),
    );

    expect(registered.user).toMatchObject({
      email: "register_writer@integration.test",
      username: "register_writer",
      role: "USER",
      kind: "HUMAN",
      writerApproved: false,
    });
    expect(registered.user).not.toHaveProperty("passwordHash");
    expect(await authenticateSession(integrationDatabase, registered.session.token)).toMatchObject({
      userId: registered.user.id,
      user: { writerApproved: false },
    });
    await expect(
      createTopic(registered.user.id, "Onay bekleyen yazar başlığı"),
    ).rejects.toMatchObject({ code: "WRITER_APPROVAL_REQUIRED", status: 403 });
    await expect(
      registerHuman(
        integrationDatabase,
        registrationSchema.parse({
          ...registration("different_writer"),
          email: input.email.toUpperCase(),
        }),
        { userAgent: null, ip: null },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "EMAIL_TAKEN", status: 409 });
    await expect(
      registerHuman(
        integrationDatabase,
        registrationSchema.parse({
          ...registration("register_writer"),
          email: "unique@integration.test",
        }),
        { userAgent: null, ip: null },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "USERNAME_TAKEN", status: 409 });
    expect(await integrationDatabase.user.count()).toBe(1);
  });

  it("rejects a public alias as a new username (F04)", async () => {
    // `/yazar/centik` apartmanfilozofu'ya çözülür; bu adla açılan hesabın
    // profil adresi gölgelenirdi.
    await expect(
      registerHuman(
        integrationDatabase,
        registrationSchema.parse({
          ...registration("centik"),
          email: "alias_owner@integration.test",
        }),
        { userAgent: null, ip: null },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "USERNAME_TAKEN", status: 409 });
    expect(await integrationDatabase.user.count({ where: { usernameNormalized: "centik" } })).toBe(
      0,
    );
  });

  it("requires exact admin approval before a newly registered human can publish", async () => {
    const registered = await registerHuman(
      integrationDatabase,
      registration("pending_writer"),
      { userAgent: "integration-browser", ip: "203.0.113.11" },
      randomUUID(),
    );
    const admin = await createUser("writer_approval_admin");
    const secondAdmin = await createUser("approval_second_admin");
    const moderator = await createUser("writer_approval_moderator");
    const existingWriter = await createUser("approval_existing_writer");
    const existingTopic = await createTopic(
      existingWriter.id,
      "Onay bekleyen kullanıcı için mevcut başlık",
    );
    await integrationDatabase.user.update({ where: { id: admin.id }, data: { role: "ADMIN" } });
    await integrationDatabase.user.update({
      where: { id: secondAdmin.id },
      data: { role: "ADMIN" },
    });
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    const reason = { reason: "Yeni kullanıcının yazar başvurusu admin tarafından doğrulandı." };

    await expect(
      approveUserWriter(integrationDatabase, actor(moderator.id), registered.user.id, reason),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    await expect(
      createTopic(registered.user.id, "Onaysız yayın denemesi başlığı"),
    ).rejects.toMatchObject({ code: "WRITER_APPROVAL_REQUIRED", status: 403 });
    await expect(
      createEntry(integrationDatabase, actor(registered.user.id), existingTopic.topic.id, {
        body: "Admin onayı olmadan gönderilmemesi gereken yeterince uzun bir entry metni.",
      }),
    ).rejects.toMatchObject({ code: "WRITER_APPROVAL_REQUIRED", status: 403 });
    await expect(
      setModeratorRole(integrationDatabase, actor(admin.id), registered.user.id, true, reason),
    ).rejects.toMatchObject({ code: "WRITER_APPROVAL_REQUIRED", status: 409 });

    // Yazar alımı kapalıyken (Gökhan, 10 Ekim) admin de onay veremez ve okur yazamaz.
    process.env.WRITER_INTAKE = "closed";
    try {
      await expect(
        approveUserWriter(integrationDatabase, actor(admin.id), registered.user.id, reason),
      ).rejects.toMatchObject({ code: "WRITER_INTAKE_CLOSED", status: 409 });
      await expect(
        createEntry(integrationDatabase, actor(registered.user.id), existingTopic.topic.id, {
          body: "Yazar alımı kapalıyken gönderilmemesi gereken yeterince uzun bir entry metni.",
        }),
      ).rejects.toMatchObject({
        code: "WRITER_APPROVAL_REQUIRED",
        status: 403,
        message: "Yazar alımı şimdilik kapalı.",
      });
    } finally {
      process.env.WRITER_INTAKE = "open";
    }

    const approvalOutcomes = await Promise.allSettled([
      approveUserWriter(integrationDatabase, actor(admin.id), registered.user.id, reason),
      approveUserWriter(integrationDatabase, actor(secondAdmin.id), registered.user.id, reason),
    ]);
    expect(approvalOutcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(approvalOutcomes.find((outcome) => outcome.status === "rejected")).toMatchObject({
      status: "rejected",
      reason: { code: "FORBIDDEN", status: 409 },
    });
    await expect(
      createEntry(integrationDatabase, actor(registered.user.id), existingTopic.topic.id, {
        body: "Admin onayından sonra yayınlanan yeterince uzun bir doğrulama entry metni.",
      }),
    ).resolves.toMatchObject({ status: "ACTIVE" });
    await expect(
      createTopic(registered.user.id, "Admin onaylı yazar başlığı"),
    ).resolves.toMatchObject({ topic: { status: "ACTIVE" }, entry: { status: "ACTIVE" } });

    expect(
      await integrationDatabase.moderationAction.count({
        where: { targetId: registered.user.id, actionType: "USER_WRITER_APPROVED" },
      }),
    ).toBe(1);
    expect(
      await integrationDatabase.auditLog.count({
        where: { entityId: registered.user.id, action: "user.writer_approved" },
      }),
    ).toBe(1);
    expect(
      await integrationDatabase.outboxEvent.count({
        where: { aggregateId: registered.user.id, eventType: "user.writer_approved" },
      }),
    ).toBe(1);
  });

  it("maps a concurrent registration email race to EMAIL_TAKEN after rollback", async () => {
    const sharedEmail = "registration_email_race@integration.test";
    const inputs = [
      registrationSchema.parse({ ...registration("email_race_one"), email: sharedEmail }),
      registrationSchema.parse({ ...registration("email_race_two"), email: sharedEmail }),
    ];
    const heldWrites = await holdUserWriteLock();
    const outcomesPromise = Promise.allSettled(
      inputs.map((input) =>
        registerHuman(integrationDatabase, input, { userAgent: null, ip: null }, randomUUID()),
      ),
    );

    try {
      await waitForBlockedUserWrites(2);
    } finally {
      await heldWrites.release();
    }
    const outcomes = await outcomesPromise;

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(outcomes.find((outcome) => outcome.status === "rejected")).toMatchObject({
      reason: { code: "EMAIL_TAKEN", status: 409 },
    });
    expect(await integrationDatabase.user.count({ where: { emailNormalized: sharedEmail } })).toBe(
      1,
    );
    expect(await integrationDatabase.session.count()).toBe(1);
    expect(await integrationDatabase.auditLog.count({ where: { action: "user.registered" } })).toBe(
      1,
    );
  });

  it("maps a concurrent registration username race to USERNAME_TAKEN after rollback", async () => {
    const sharedUsername = "registration_username_race";
    const inputs = [
      registrationSchema.parse({
        ...registration("username_race_email_one"),
        username: sharedUsername,
      }),
      registrationSchema.parse({
        ...registration("username_race_email_two"),
        username: sharedUsername,
      }),
    ];
    const heldWrites = await holdUserWriteLock();
    const outcomesPromise = Promise.allSettled(
      inputs.map((input) =>
        registerHuman(integrationDatabase, input, { userAgent: null, ip: null }, randomUUID()),
      ),
    );

    try {
      await waitForBlockedUserWrites(2);
    } finally {
      await heldWrites.release();
    }
    const outcomes = await outcomesPromise;

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(outcomes.find((outcome) => outcome.status === "rejected")).toMatchObject({
      reason: { code: "USERNAME_TAKEN", status: 409 },
    });
    expect(
      await integrationDatabase.user.count({ where: { usernameNormalized: sharedUsername } }),
    ).toBe(1);
    expect(await integrationDatabase.session.count()).toBe(1);
    expect(await integrationDatabase.auditLog.count({ where: { action: "user.registered" } })).toBe(
      1,
    );
  });

  it("maps concurrent email changes to one success and one EMAIL_TAKEN conflict", async () => {
    const password = "EmailChangeRacePassword123!";
    const [first, second] = await Promise.all([
      createUser("email_change_race_one"),
      createUser("email_change_race_two"),
    ]);
    await integrationDatabase.user.updateMany({
      where: { id: { in: [first.id, second.id] } },
      data: { passwordHash: await hashPassword(password) },
    });
    const sharedEmail = "email_change_race_shared@integration.test";
    const heldWrites = await holdUserWriteLock();
    const outcomesPromise = Promise.allSettled(
      [first.id, second.id].map((userId) =>
        changeEmail(
          integrationDatabase,
          userId,
          { email: sharedEmail, currentPassword: password },
          randomUUID(),
        ),
      ),
    );

    try {
      await waitForBlockedUserWrites(2);
    } finally {
      await heldWrites.release();
    }
    const outcomes = await outcomesPromise;

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(outcomes.find((outcome) => outcome.status === "rejected")).toMatchObject({
      reason: { code: "EMAIL_TAKEN", status: 409 },
    });
    expect(await integrationDatabase.user.count({ where: { emailNormalized: sharedEmail } })).toBe(
      1,
    );
    expect(
      await integrationDatabase.auditLog.count({ where: { action: "user.email_changed" } }),
    ).toBe(1);
  });

  it("logs in with a generic invalid-credential response and creates a new session", async () => {
    const input = registration("login_writer");
    const registered = await registerHuman(
      integrationDatabase,
      input,
      { userAgent: null, ip: null },
      randomUUID(),
    );
    await integrationDatabase.user.update({
      where: { id: registered.user.id },
      data: {
        passwordHash: await hash(input.password, {
          algorithm: 2,
          memoryCost: 8192,
          timeCost: 1,
          parallelism: 1,
          outputLen: 32,
        }),
      },
    });
    const loggedIn = await loginHuman(
      integrationDatabase,
      { email: input.email, password: input.password },
      { userAgent: "login-agent", ip: "198.51.100.5" },
      randomUUID(),
    );
    expect(loggedIn.user.id).toBe(registered.user.id);
    expect(loggedIn.session.id).not.toBe(registered.session.id);
    expect(
      (await integrationDatabase.user.findUniqueOrThrow({ where: { id: registered.user.id } }))
        .passwordHash,
    ).toContain("m=65536,t=3,p=1");

    for (const invalid of [
      { email: input.email, password: "WrongPassword123!" },
      { email: "missing@integration.test", password: "WrongPassword123!" },
    ]) {
      await expect(
        loginHuman(integrationDatabase, invalid, { userAgent: null, ip: null }, randomUUID()),
      ).rejects.toMatchObject({
        code: "INVALID_CREDENTIALS",
        status: 401,
        message: "E-posta veya şifre hatalı.",
      });
    }
  });

  it("serializes login behind a password change and rejects the stale password", async () => {
    const input = registration("login_password_race");
    const registered = await registerHuman(
      integrationDatabase,
      input,
      { userAgent: "current-session", ip: null },
      randomUUID(),
    );
    const newPassword = "LoginRaceNewPassword456!";
    const heldUserState = await holdAdvisoryLock(`user-state:${registered.user.id}`);
    const passwordOutcome = changePassword(
      integrationDatabase,
      registered.user.id,
      registered.session.id,
      {
        currentPassword: input.password,
        newPassword,
        newPasswordConfirmation: newPassword,
      },
      randomUUID(),
      { userAgent: "password-change", ip: null },
    ).then(
      () => ({ status: "fulfilled" as const }),
      (reason: unknown) => ({ status: "rejected" as const, reason }),
    );

    try {
      await waitForBlockedAdvisoryLocks(1);
      const loginOutcome = loginHuman(
        integrationDatabase,
        { email: input.email, password: input.password },
        { userAgent: "stale-login", ip: null },
        randomUUID(),
      ).then(
        () => ({ status: "fulfilled" as const }),
        (reason: unknown) => ({ status: "rejected" as const, reason }),
      );
      await waitForBlockedAdvisoryLocks(2);
      await heldUserState.release();

      expect(await passwordOutcome).toEqual({ status: "fulfilled" });
      expect(await loginOutcome).toMatchObject({
        status: "rejected",
        reason: {
          code: "INVALID_CREDENTIALS",
          status: 401,
          message: "E-posta veya şifre hatalı.",
        },
      });
    } finally {
      await heldUserState.release();
    }

    expect(
      await integrationDatabase.session.count({
        where: { userId: registered.user.id, revokedAt: null },
      }),
    ).toBe(1);
    expect(
      await integrationDatabase.auditLog.count({
        where: { actorId: registered.user.id, action: "session.created" },
      }),
    ).toBe(0);
    await expect(
      loginHuman(
        integrationDatabase,
        { email: input.email, password: newPassword },
        { userAgent: "fresh-login", ip: null },
        randomUUID(),
      ),
    ).resolves.toMatchObject({ user: { id: registered.user.id } });
  });

  it("lists, rotates and revokes owned sessions", async () => {
    const input = registration("session_writer");
    const registered = await registerHuman(
      integrationDatabase,
      input,
      { userAgent: "first-agent", ip: null },
      randomUUID(),
    );
    const second = await loginHuman(
      integrationDatabase,
      { email: input.email, password: input.password },
      { userAgent: "second-agent", ip: null },
      randomUUID(),
    );
    expect(
      await activeSessions(integrationDatabase, registered.user.id, registered.session.id),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: registered.session.id, current: true }),
        expect.objectContaining({ id: second.session.id, current: false }),
      ]),
    );
    const csrfToken = await rotateCsrfToken(integrationDatabase, registered.session.id);
    expect(csrfToken.length).toBeGreaterThan(40);
    await expect(
      endOwnedSession(integrationDatabase, randomUUID(), second.session.id),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    await endOwnedSession(integrationDatabase, registered.user.id, second.session.id);
    expect(await authenticateSession(integrationDatabase, second.session.token)).toBeNull();
    await endSession(integrationDatabase, registered.session.id);
    await expect(
      requireSession(integrationDatabase, registered.session.token),
    ).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
      status: 401,
    });
  });

  it("changes profile, email and password; password change rotates the current session", async () => {
    const input = registration("account_writer");
    const registered = await registerHuman(
      integrationDatabase,
      input,
      { userAgent: "first-agent", ip: null },
      randomUUID(),
    );
    const second = await loginHuman(
      integrationDatabase,
      { email: input.email, password: input.password },
      { userAgent: "second-agent", ip: null },
      randomUUID(),
    );
    expect(
      await updateProfile(
        integrationDatabase,
        registered.user.id,
        { displayName: "Yeni Görünen Ad", bio: "PostgreSQL profil testi" },
        randomUUID(),
      ),
    ).toMatchObject({ displayName: "Yeni Görünen Ad", bio: "PostgreSQL profil testi" });
    const changedEmail = "changed_account@integration.test";
    expect(
      await changeEmail(
        integrationDatabase,
        registered.user.id,
        { email: changedEmail, currentPassword: input.password },
        randomUUID(),
      ),
    ).toMatchObject({ email: changedEmail });
    const newPassword = "ChangedIntegrationPassword456!";
    const rotated = await changePassword(
      integrationDatabase,
      registered.user.id,
      registered.session.id,
      {
        currentPassword: input.password,
        newPassword,
        newPasswordConfirmation: newPassword,
      },
      randomUUID(),
      { userAgent: "password-change", ip: null },
    );
    // F06: mevcut oturumun token'ı da geçersiz; yerine yeni oturum verildi.
    expect(await authenticateSession(integrationDatabase, registered.session.token)).toBeNull();
    expect(await authenticateSession(integrationDatabase, second.session.token)).toBeNull();
    expect(rotated.id).not.toBe(registered.session.id);
    expect(await authenticateSession(integrationDatabase, rotated.token)).toMatchObject({
      id: rotated.id,
      userId: registered.user.id,
    });
    await endOtherSessions(integrationDatabase, registered.user.id, rotated.id);
    expect(
      await loginHuman(
        integrationDatabase,
        { email: changedEmail, password: newPassword },
        { userAgent: null, ip: null },
        randomUUID(),
      ),
    ).toMatchObject({ user: { id: registered.user.id } });
  });

  it("does not change the password or issue a session when the current session was already revoked", async () => {
    // F06: şifre değişimi mevcut oturumu yenilediği için, o oturum bu arada başka
    // yerden kapatıldıysa yeni oturum verilmemeli ve şifre değişmemeli.
    const input = registration("password_revoked_session");
    const registered = await registerHuman(
      integrationDatabase,
      input,
      { userAgent: "current-session", ip: null },
      randomUUID(),
    );
    await endOwnedSession(integrationDatabase, registered.user.id, registered.session.id);
    const newPassword = "RevokedSessionPassword456!";
    await expect(
      changePassword(
        integrationDatabase,
        registered.user.id,
        registered.session.id,
        { currentPassword: input.password, newPassword, newPasswordConfirmation: newPassword },
        randomUUID(),
        { userAgent: "password-change", ip: null },
      ),
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(
      await activeSessions(integrationDatabase, registered.user.id, registered.session.id),
    ).toEqual([]);
    await expect(
      loginHuman(
        integrationDatabase,
        { email: input.email, password: input.password },
        { userAgent: null, ip: null },
        randomUUID(),
      ),
    ).resolves.toMatchObject({ user: { id: registered.user.id } });
  });

  it("serializes password and email changes so a stale current password is rejected", async () => {
    const input = registration("sensitive_account_race");
    const registered = await registerHuman(
      integrationDatabase,
      input,
      { userAgent: "current-session", ip: null },
      randomUUID(),
    );
    const otherSession = await loginHuman(
      integrationDatabase,
      { email: input.email, password: input.password },
      { userAgent: "other-session", ip: null },
      randomUUID(),
    );
    const newPassword = "SerializedPasswordChange456!";
    const heldUserState = await holdAdvisoryLock(`user-state:${registered.user.id}`);
    const passwordOutcome = changePassword(
      integrationDatabase,
      registered.user.id,
      registered.session.id,
      {
        currentPassword: input.password,
        newPassword,
        newPasswordConfirmation: newPassword,
      },
      randomUUID(),
      { userAgent: "password-change", ip: null },
    ).then(
      (issued) => ({ status: "fulfilled" as const, issued }),
      (reason: unknown) => ({ status: "rejected" as const, reason }),
    );
    let rotatedToken = "";

    try {
      await waitForBlockedAdvisoryLocks(1);
      const emailOutcome = changeEmail(
        integrationDatabase,
        registered.user.id,
        { email: "stale_password_must_not_win@integration.test", currentPassword: input.password },
        randomUUID(),
      ).then(
        () => ({ status: "fulfilled" as const }),
        (reason: unknown) => ({ status: "rejected" as const, reason }),
      );
      await waitForBlockedAdvisoryLocks(2);
      await heldUserState.release();

      const password = await passwordOutcome;
      expect(password.status).toBe("fulfilled");
      if (password.status === "fulfilled") rotatedToken = password.issued.token;
      expect(await emailOutcome).toMatchObject({
        status: "rejected",
        reason: { code: "INVALID_CREDENTIALS", status: 401 },
      });
    } finally {
      await heldUserState.release();
    }

    expect(
      await integrationDatabase.user.findUniqueOrThrow({ where: { id: registered.user.id } }),
    ).toMatchObject({ email: input.email, emailNormalized: input.email });
    // F06: mevcut oturum da yenilendi; eski token geçersiz, yenisi geçerli.
    expect(await authenticateSession(integrationDatabase, registered.session.token)).toBeNull();
    expect(await authenticateSession(integrationDatabase, rotatedToken)).toMatchObject({
      userId: registered.user.id,
    });
    expect(await authenticateSession(integrationDatabase, otherSession.session.token)).toBeNull();
    await expect(
      loginHuman(
        integrationDatabase,
        { email: input.email, password: input.password },
        { userAgent: null, ip: null },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS", status: 401 });
    await expect(
      loginHuman(
        integrationDatabase,
        { email: input.email, password: newPassword },
        { userAgent: null, ip: null },
        randomUUID(),
      ),
    ).resolves.toMatchObject({ user: { id: registered.user.id } });
    expect(
      await integrationDatabase.auditLog.count({
        where: { actorId: registered.user.id, action: "user.password_changed" },
      }),
    ).toBe(1);
    expect(
      await integrationDatabase.auditLog.count({
        where: { actorId: registered.user.id, action: "user.email_changed" },
      }),
    ).toBe(0);
  });

  it("anonymizes a normal account and deletes private interactions", async () => {
    const input = registration("deactivate_writer");
    const registered = await registerHuman(
      integrationDatabase,
      input,
      { userAgent: null, ip: null },
      randomUUID(),
    );
    const other = await createUser("deactivate_other");
    const topic = await createTopic(other.id, "Anonimleştirme başlığı");
    await putBookmark(integrationDatabase, actor(registered.user.id), topic.entry.id);
    await putFollow(integrationDatabase, actor(registered.user.id), topic.topic.id);
    await putBlock(integrationDatabase, actor(registered.user.id), other.id);

    await deactivateAccount(
      integrationDatabase,
      registered.user.id,
      { currentPassword: input.password, usernameConfirmation: input.username },
      randomUUID(),
    );

    expect(
      await integrationDatabase.user.findUniqueOrThrow({ where: { id: registered.user.id } }),
    ).toMatchObject({
      status: "DEACTIVATED",
      displayName: "silinmiş hesap",
      bio: null,
    });
    expect(
      await integrationDatabase.entryBookmark.count({ where: { userId: registered.user.id } }),
    ).toBe(0);
    expect(
      await integrationDatabase.topicFollow.count({ where: { userId: registered.user.id } }),
    ).toBe(0);
    expect(
      await integrationDatabase.userBlock.count({ where: { blockerId: registered.user.id } }),
    ).toBe(0);
    await expect(
      loginHuman(
        integrationDatabase,
        { email: input.email, password: input.password },
        { userAgent: null, ip: null },
        randomUUID(),
      ),
    ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS", status: 401 });
  });

  it("serializes deactivation vote cleanup with a concurrent vote and recalculates only affected entries", async () => {
    const input = registration("deactivation_vote_race");
    const registered = await registerHuman(
      integrationDatabase,
      input,
      { userAgent: null, ip: null },
      randomUUID(),
    );
    const author = await createUser("deactivation_vote_author");
    const concurrentVoter = await createUser("deactivation_concurrent_voter");
    const affected = await createTopic(author.id, "Deactivation vote counter race");
    const unrelated = await createTopic(author.id, "Unrelated counter must remain untouched");
    await setVote(integrationDatabase, actor(registered.user.id), affected.entry.id, 1);
    await integrationDatabase.entry.update({
      where: { id: unrelated.entry.id },
      data: { upvoteCount: 41, downvoteCount: 12, score: 29 },
    });

    const heldVoteCounter = await holdAdvisoryLock(`entry-vote:${affected.entry.id}`);
    const deactivationOutcome = deactivateAccount(
      integrationDatabase,
      registered.user.id,
      { currentPassword: input.password, usernameConfirmation: input.username },
      randomUUID(),
    ).then(
      () => ({ status: "fulfilled" as const }),
      (reason: unknown) => ({ status: "rejected" as const, reason }),
    );

    try {
      await waitForBlockedAdvisoryLocks(1);
      const voteOutcome = setVote(
        integrationDatabase,
        actor(concurrentVoter.id),
        affected.entry.id,
        -1,
      ).then(
        () => ({ status: "fulfilled" as const }),
        (reason: unknown) => ({ status: "rejected" as const, reason }),
      );
      await waitForBlockedAdvisoryLocks(2);
      await heldVoteCounter.release();

      expect(await deactivationOutcome).toEqual({ status: "fulfilled" });
      expect(await voteOutcome).toEqual({ status: "fulfilled" });
    } finally {
      await heldVoteCounter.release();
    }

    expect(
      await integrationDatabase.entryVote.count({ where: { userId: registered.user.id } }),
    ).toBe(0);
    expect(
      await integrationDatabase.entry.findUniqueOrThrow({ where: { id: affected.entry.id } }),
    ).toMatchObject({ upvoteCount: 0, downvoteCount: 1, score: -1 });
    expect(
      await integrationDatabase.entry.findUniqueOrThrow({ where: { id: unrelated.entry.id } }),
    ).toMatchObject({ upvoteCount: 41, downvoteCount: 12, score: 29 });
  });

  it("serializes account deactivation ahead of a concurrent authenticated write", async () => {
    const input = registration("deactivation_write_race");
    const registered = await registerHuman(
      integrationDatabase,
      input,
      { userAgent: null, ip: null },
      randomUUID(),
    );
    const heldRow = await holdUserRowLock(registered.user.id);
    const deactivationOutcome = deactivateAccount(
      integrationDatabase,
      registered.user.id,
      { currentPassword: input.password, usernameConfirmation: input.username },
      randomUUID(),
    ).then(
      () => ({ status: "fulfilled" as const }),
      (reason: unknown) => ({ status: "rejected" as const, reason }),
    );

    try {
      await waitForBlockedUserUpdate();
      const profileOutcome = updateProfile(
        integrationDatabase,
        registered.user.id,
        { displayName: "Yarış sonrası yazılmamalı", bio: "Bu profil mutasyonu reddedilmeli." },
        randomUUID(),
      ).then(
        () => ({ status: "fulfilled" as const }),
        (reason: unknown) => ({ status: "rejected" as const, reason }),
      );
      await waitForBlockedUserMutationLock();
      await heldRow.release();

      expect(await deactivationOutcome).toEqual({ status: "fulfilled" });
      expect(await profileOutcome).toMatchObject({
        status: "rejected",
        reason: { code: "AUTH_REQUIRED", status: 401 },
      });
    } finally {
      await heldRow.release();
    }

    expect(
      await integrationDatabase.user.findUniqueOrThrow({ where: { id: registered.user.id } }),
    ).toMatchObject({ status: "DEACTIVATED", displayName: "silinmiş hesap", bio: null });
    expect(
      await integrationDatabase.auditLog.count({
        where: { actorId: registered.user.id, action: "user.profile_updated" },
      }),
    ).toBe(0);
  });

  it("lets a suspended user manage profile, security and sessions before deactivation", async () => {
    const input = registration("suspended_account_settings");
    const registered = await registerHuman(
      integrationDatabase,
      input,
      { userAgent: "initial-session", ip: null },
      randomUUID(),
    );
    await integrationDatabase.user.update({
      where: { id: registered.user.id },
      data: { status: "SUSPENDED" },
    });

    const loggedIn = await loginHuman(
      integrationDatabase,
      { email: input.email, password: input.password },
      { userAgent: "suspended-login", ip: null },
      randomUUID(),
    );
    expect(loggedIn.user.status).toBe("SUSPENDED");

    const profile = await updateProfile(
      integrationDatabase,
      registered.user.id,
      { displayName: "Askıdayken Ayarlanabilir", bio: "Hesap ayarları erişilebilir kalır." },
      randomUUID(),
    );
    expect(profile).toMatchObject({
      status: "SUSPENDED",
      displayName: "Askıdayken Ayarlanabilir",
    });

    const changedEmail = "suspended_account_settings_new@integration.test";
    await expect(
      changeEmail(
        integrationDatabase,
        registered.user.id,
        { email: changedEmail, currentPassword: input.password },
        randomUUID(),
      ),
    ).resolves.toMatchObject({ email: changedEmail, status: "SUSPENDED" });

    const newPassword = "SuspendedSettingsPassword456!";
    const rotated = await changePassword(
      integrationDatabase,
      registered.user.id,
      loggedIn.session.id,
      {
        currentPassword: input.password,
        newPassword,
        newPasswordConfirmation: newPassword,
      },
      randomUUID(),
      { userAgent: "password-change", ip: null },
    );
    const sessionsAfterPassword = await activeSessions(
      integrationDatabase,
      registered.user.id,
      rotated.id,
    );
    expect(sessionsAfterPassword).toEqual([
      expect.objectContaining({ id: rotated.id, current: true }),
    ]);

    const relogged = await loginHuman(
      integrationDatabase,
      { email: changedEmail, password: newPassword },
      { userAgent: "suspended-relogin", ip: null },
      randomUUID(),
    );
    expect(relogged.user.status).toBe("SUSPENDED");
    await endOtherSessions(integrationDatabase, registered.user.id, relogged.session.id);
    expect(
      await activeSessions(integrationDatabase, registered.user.id, relogged.session.id),
    ).toEqual([expect.objectContaining({ id: relogged.session.id, current: true })]);

    await deactivateAccount(
      integrationDatabase,
      registered.user.id,
      { currentPassword: newPassword, usernameConfirmation: input.username },
      randomUUID(),
    );
    expect(
      await integrationDatabase.user.findUniqueOrThrow({ where: { id: registered.user.id } }),
    ).toMatchObject({ status: "DEACTIVATED", displayName: "silinmiş hesap" });
  });

  it("enforces an atomic PostgreSQL fixed-window rate limit", async () => {
    const identifier = "203.0.113.77";
    const rule = { action: "integration:limit", limit: 2, windowMs: 60_000 };
    const now = new Date("2026-07-17T09:00:30.000Z");
    await enforceRateLimit(integrationDatabase, identifier, rule, now);
    await enforceRateLimit(integrationDatabase, identifier, rule, now);
    await expect(
      enforceRateLimit(integrationDatabase, identifier, rule, now),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
      status: 429,
      headers: { "Retry-After": "30" },
    });
    const bucket = await integrationDatabase.rateLimitBucket.findFirstOrThrow();
    expect(bucket.keyHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(bucket.keyHash).not.toContain(identifier);
    expect(await integrationDatabase.rateLimitBucket.count()).toBe(1);
  });

  it("enforces the strict entry interval atomically across fixed-window boundaries", async () => {
    const identifier = "user:65ddf4d2-ce2e-40cc-af27-d7d479696540";
    const rule = {
      action: "integration:minimum-interval",
      minimumIntervalMs: 10_000,
      strategy: "minimum-interval" as const,
    };
    const first = new Date("2026-07-17T09:00:09.999Z");
    await enforceRateLimit(integrationDatabase, identifier, rule, first);

    await expect(
      enforceRateLimit(integrationDatabase, identifier, rule, new Date(first.getTime() + 9_999)),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
      status: 429,
      headers: { "Retry-After": "10" },
    });

    await enforceRateLimit(
      integrationDatabase,
      identifier,
      rule,
      new Date(first.getTime() + 10_000),
    );
    const concurrent = await Promise.allSettled([
      enforceRateLimit(integrationDatabase, identifier, rule, new Date(first.getTime() + 20_000)),
      enforceRateLimit(integrationDatabase, identifier, rule, new Date(first.getTime() + 20_000)),
    ]);
    expect(concurrent.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(concurrent.find((result) => result.status === "rejected")).toMatchObject({
      reason: { code: "RATE_LIMITED", status: 429 },
    });

    const bucket = await integrationDatabase.rateLimitBucket.findFirstOrThrow({
      where: { action: rule.action },
    });
    expect(bucket.count).toBe(3);
    expect(bucket.windowStart).toEqual(new Date(0));
    expect(bucket.keyHash).not.toContain(identifier);
  });
});

describe("topics and entries with PostgreSQL", () => {
  it("assigns separate immutable public ids and resolves canonical public references", async () => {
    const writer = await createUser("public_id_writer");
    const first = await createTopic(writer.id, "Sayısal public id başlığı");
    const second = await createTopic(writer.id, "İkinci sayısal public id başlığı");

    expect(first.topic.publicId).toBeGreaterThan(0);
    expect(first.entry.publicId).toBeGreaterThan(0);
    expect(second.topic.publicId).toBe(first.topic.publicId + 1);
    expect(second.entry.publicId).toBe(first.entry.publicId + 1);
    await expect(
      getTopicByPublicId(integrationDatabase, first.topic.publicId, null),
    ).resolves.toMatchObject({
      id: first.topic.id,
      url: `/baslik/sayisal-public-id-basligi--${first.topic.publicId}`,
    });
    await expect(
      getEntryByPublicId(integrationDatabase, first.entry.publicId, null),
    ).resolves.toMatchObject({
      id: first.entry.id,
      publicId: first.entry.publicId,
    });
    await expect(
      integrationDatabase.$executeRaw`
        UPDATE "topics"
        SET "publicId" = ${first.topic.publicId + 1000}
        WHERE id = ${first.topic.id}::uuid
      `,
    ).rejects.toThrow(/publicId is immutable/u);
  });

  it("creates a topic and first entry atomically and rejects normalized duplicates", async () => {
    const writer = await createUser("writer_one");
    const created = await createTopic(writer.id, "  İyi   Bir\nBaşlık  ");

    expect(created.topic.title).toBe("İyi Bir Başlık");
    expect(created.topic.normalizedTitle).toBe("iyi bir başlık");
    expect(created.topic.entryCount).toBe(1);
    expect(created.entry.body).toContain("transaction içinde");
    await expect(createTopic(writer.id, "iyi bir başlık")).rejects.toMatchObject({
      code: "TOPIC_EXISTS",
      status: 409,
      details: {
        canonicalTopic: {
          id: created.topic.id,
          title: created.topic.title,
          url: created.topic.url,
        },
      },
    });
    expect(await integrationDatabase.topic.count()).toBe(1);
    expect(await integrationDatabase.entry.count()).toBe(1);
  });

  it("suggests an existing canonical topic for suffix variants while preserving human override", async () => {
    const writer = await createUser("canonical_suggestion_writer");
    const canonical = await createTopic(writer.id, "Elma");

    await expect(createTopic(writer.id, "Elma hakkında bilgi")).rejects.toMatchObject({
      code: "TOPIC_CANONICAL_SUGGESTION",
      status: 409,
      details: {
        canonicalTopic: {
          id: canonical.topic.id,
          title: canonical.topic.title,
          url: canonical.topic.url,
        },
        canonicalQuery: "Elma",
        canonicalReason: "ABOUT_SUFFIX",
      },
    });
    await expect(createTopic(writer.id, "Elma nedir?")).rejects.toMatchObject({
      code: "TOPIC_CANONICAL_SUGGESTION",
      status: 409,
      details: {
        canonicalTopic: {
          id: canonical.topic.id,
          title: canonical.topic.title,
          url: canonical.topic.url,
        },
        canonicalQuery: "Elma",
        canonicalReason: "QUESTION_SUFFIX",
      },
    });
    const distinctQuestion = await createTopicWithFirstEntry(
      integrationDatabase,
      actor(writer.id),
      {
        title: "Elma nedir",
        entryBody:
          "“Elma nedir?” sorusunun çocuk dilindeki kültürel yerini anlatan bağımsız entry.",
        canonicalOverride: true,
      },
    );
    expect(distinctQuestion.topic.title).toBe("Elma nedir");
    expect(await integrationDatabase.topic.count()).toBe(2);
    expect(await integrationDatabase.entry.count()).toBe(2);
  });

  it("uses aliases as canonical creation suggestions", async () => {
    const writer = await createUser("canonical_alias_writer");
    const canonical = await createTopic(writer.id, "Açık Kaynak Yazılım");
    await integrationDatabase.topicAlias.create({
      data: {
        topicId: canonical.topic.id,
        title: "Özgür Yazılım",
        normalizedTitle: normalizeTopicTitle("Özgür Yazılım"),
        slug: "ozgur-yazilim",
      },
    });
    await expect(createTopic(writer.id, "Özgür Yazılım hakkında")).rejects.toMatchObject({
      code: "TOPIC_CANONICAL_SUGGESTION",
      details: {
        canonicalTopic: { id: canonical.topic.id },
        canonicalQuery: "Özgür Yazılım",
      },
    });
  });

  it("keeps human publication immediate instead of turning constitutional guidance into premoderation", async () => {
    const writer = await createUser("human_constitution_writer");
    const topic = await createTopic(writer.id, "Anayasa rehberi ve ardıl moderasyon");
    const entry = await createEntry(integrationDatabase, actor(writer.id), topic.topic.id, {
      body: "Üstteki entry yanlış ifadesi formatça sorunlu olsa da insan yayını ön denetime girmez.",
    });
    expect(entry).toMatchObject({
      status: "ACTIVE",
      authorId: writer.id,
      topicId: topic.topic.id,
    });
  });

  it("returns topic visibility, follow, merge and paginated sitemap contracts", async () => {
    const owner = await createUser("topic_contract_owner");
    const follower = await createUser("topic_contract_follower");
    const moderator = await createUser("topic_contract_moderator");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await grantReviewCapability(moderator.id, "FORMAT_MODERATOR");
    const source = await createTopic(
      owner.id,
      "Görünürlük ve sitemap başlığı",
      SUBSTANTIAL_ENTRY_BODY,
    );
    const target = await createTopic(owner.id, "Birleşme hedefi başlığı", SUBSTANTIAL_ENTRY_BODY);
    await integrationDatabase.agentGlobalSettings.update({
      where: { id: "global" },
      data: { sitemapDelayMinutes: 0 },
    });
    await putFollow(integrationDatabase, actor(follower.id), source.topic.id);

    await expect(
      getTopic(integrationDatabase, source.topic.id, {
        userId: follower.id,
        role: "USER",
        status: "ACTIVE",
      }),
    ).resolves.toMatchObject({ id: source.topic.id, following: true, status: "ACTIVE" });
    expect(await getSitemapTopicCount(integrationDatabase)).toBe(2);
    await expect(
      getSitemapTopics(integrationDatabase, { page: 0, pageSize: 1 }),
    ).resolves.toHaveLength(1);
    await expect(
      getSitemapTopics(integrationDatabase, { page: 1, pageSize: 1 }),
    ).resolves.toHaveLength(1);

    const reason = { reason: "Topic görünürlük sözleşmesini doğrulayan yeterli test gerekçesi." };
    await setTopicVisibility(
      integrationDatabase,
      actor(moderator.id),
      source.topic.id,
      true,
      reason,
    );
    await expect(getTopic(integrationDatabase, source.topic.id, null)).rejects.toMatchObject({
      code: "TOPIC_NOT_FOUND",
      status: 404,
    });
    await expect(
      getTopic(integrationDatabase, source.topic.id, {
        userId: owner.id,
        role: "USER",
        status: "ACTIVE",
      }),
    ).resolves.toMatchObject({ status: "HIDDEN" });
    await expect(
      getTopic(integrationDatabase, source.topic.id, {
        userId: moderator.id,
        role: "MODERATOR",
        status: "ACTIVE",
      }),
    ).resolves.toMatchObject({ status: "HIDDEN" });
    await setTopicVisibility(
      integrationDatabase,
      actor(moderator.id),
      source.topic.id,
      false,
      reason,
    );
    await mergeTopic(integrationDatabase, actor(moderator.id), source.topic.id, {
      targetTopicId: target.topic.id,
      reason: "Topic canonical birleşme sözleşmesini doğrulayan yeterli test gerekçesi.",
    });
    await expect(getTopic(integrationDatabase, source.topic.id, null)).rejects.toMatchObject({
      code: "TOPIC_MERGED",
      status: 409,
      details: {
        canonicalTopic: expect.objectContaining({ id: target.topic.id, url: target.topic.url }),
      },
    });
  });

  it("prevents a topic title that conflicts with an alias", async () => {
    const writer = await createUser("writer_two");
    const created = await createTopic(writer.id);
    await integrationDatabase.topicAlias.create({
      data: {
        topicId: created.topic.id,
        title: "Eski Başlık",
        normalizedTitle: normalizeTopicTitle("Eski Başlık"),
        slug: "eski-baslik",
      },
    });

    await expect(createTopic(writer.id, "ESKİ BAŞLIK")).rejects.toMatchObject({
      code: "TOPIC_EXISTS",
      status: 409,
    });
  });

  it("serializes a duplicate topic race with the advisory lock", async () => {
    const firstWriter = await createUser("race_writer_one");
    const secondWriter = await createUser("race_writer_two");
    const results = await Promise.allSettled([
      createTopic(firstWriter.id, "Yarış Koşulu Başlığı"),
      createTopic(secondWriter.id, "yarış koşulu başlığı"),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected).toMatchObject({
      status: "rejected",
      reason: { code: "TOPIC_EXISTS", status: 409 },
    });
    expect(await integrationDatabase.topic.count()).toBe(1);
    expect(await integrationDatabase.entry.count()).toBe(1);
  });

  it("leaves no entry or follow under a merged topic when create and follow race the merge", async () => {
    const author = await createUser("topic_state_race_author");
    const writer = await createUser("topic_state_race_writer");
    const follower = await createUser("topic_state_race_follower");
    const moderator = await createUser("topic_state_race_moderator");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await grantReviewCapability(moderator.id, "FORMAT_MODERATOR");
    const source = await createTopic(author.id, "Birleşme ile oluşturma yarışı kaynağı");
    const target = await createTopic(author.id, "Birleşme ile oluşturma yarışı hedefi");
    const heldLock = await holdAdvisoryLock(`topic-state:${source.topic.id}`);

    const operations = [
      createEntry(integrationDatabase, actor(writer.id), source.topic.id, {
        body: "Birleşmeyle aynı anda oluşturulup canonical başlıkta kalması gereken entry metni.",
      }),
      putFollow(integrationDatabase, actor(follower.id), source.topic.id),
      mergeTopic(integrationDatabase, actor(moderator.id), source.topic.id, {
        targetTopicId: target.topic.id,
        reason: "Create ve follow yarışında source topic boş kalmalıdır.",
      }),
    ] as const;
    const outcomesPromise = Promise.allSettled(operations);
    try {
      await waitForBlockedAdvisoryLocks(3);
    } finally {
      await heldLock.release();
    }
    const outcomes = await outcomesPromise;

    expect(outcomes[2]).toMatchObject({ status: "fulfilled" });
    if (outcomes[0]?.status === "rejected") {
      expect(outcomes[0].reason).toMatchObject({ code: "TOPIC_MERGED", status: 409 });
    }
    expect(
      await integrationDatabase.entry.count({
        where: { topic: { status: "MERGED" } },
      }),
    ).toBe(0);
    expect(
      await integrationDatabase.topicFollow.count({
        where: { topic: { status: "MERGED" } },
      }),
    ).toBe(0);
    await expect(
      integrationDatabase.topic.findUniqueOrThrow({ where: { id: source.topic.id } }),
    ).resolves.toMatchObject({
      status: "MERGED",
      mergedIntoId: target.topic.id,
      entryCount: 0,
      lastEntryAt: null,
    });
    await expectExactTopicCounter(source.topic.id);
    await expectExactTopicCounter(target.topic.id);
  });

  function adminActor(userId: string): ActorContext {
    return { ...actor(userId), actorRole: "ADMIN" };
  }

  it("blocks mergeTopic while the source topic holds an active admin write lock and preserves report decision and target lock boundaries", async () => {
    const author = await createUser("merge_lock_author");
    const reporter = await createUser("merge_lock_reporter");
    const moderator = await createUser("merge_lock_moderator");
    const admin = await createUser("merge_lock_admin");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await integrationDatabase.user.update({
      where: { id: admin.id },
      data: { role: "ADMIN" },
    });
    await grantGammazCapability(reporter.id, admin.id);
    await grantReviewCapability(moderator.id, "FORMAT_MODERATOR", admin.id);
    await grantReviewCapability(admin.id, "FORMAT_MODERATOR");

    const source = await createTopic(author.id, "Yazma kilitli birleşme kaynağı");
    const target = await createTopic(author.id, "Yazma kilitli birleşme hedefi");
    const report = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "TOPIC",
      targetId: source.topic.id,
      reason: "TOPIC_CANONICALIZATION_REQUEST",
      details: "Bu başlığın kanonik hedefe birleştirilmesi incelenmelidir.",
      evidence: { suggestedTitle: target.topic.title },
    });
    await decideReport(integrationDatabase, actor(moderator.id), report.id, "ACCEPTED", {
      resolutionNote: "Kanonik birleşme önerisi kabul edildi.",
    });

    await setAgentTopicWriteLock(integrationDatabase, adminActor(admin.id), {
      topicId: source.topic.id,
      durationMinutes: 60,
      reason: "Kaynak başlık yönetici incelemesi süresince birleştirilmemelidir.",
    });

    await expect(
      mergeTopic(integrationDatabase, actor(moderator.id), source.topic.id, {
        sourceReportId: report.id,
        targetTopicId: target.topic.id,
        reason: "Kilitliyken moderatör birleştirmesi reddedilmelidir.",
      }),
    ).rejects.toMatchObject({ code: "TOPIC_WRITE_LOCKED", status: 409 });
    await expect(
      mergeTopic(integrationDatabase, adminActor(admin.id), source.topic.id, {
        sourceReportId: report.id,
        targetTopicId: target.topic.id,
        reason: "Kilitliyken yönetici birleştirmesi de reddedilmelidir.",
      }),
    ).rejects.toMatchObject({ code: "TOPIC_WRITE_LOCKED", status: 409 });
    // Büyük/küçük harf duyarsız kendiyle birleşme engeli korunur.
    await expect(
      mergeTopic(integrationDatabase, adminActor(admin.id), source.topic.id, {
        targetTopicId: source.topic.id.toUpperCase(),
        reason: "Aynı başlık büyük harfli UUID ile de kendisiyle birleştirilemez.",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });

    expect(
      await integrationDatabase.topic.findUniqueOrThrow({ where: { id: source.topic.id } }),
    ).toMatchObject({ status: "ACTIVE", mergedIntoId: null });
    expect(
      await integrationDatabase.moderationAction.count({
        where: { actionType: "TOPIC_MERGED", targetId: source.topic.id },
      }),
    ).toBe(0);
    expect(
      await integrationDatabase.agentTopicWriteLock.count({ where: { topicId: source.topic.id } }),
    ).toBe(1);

    // Süresiz (expiresAt: null) kilit de birleştirmeyi engeller.
    await integrationDatabase.agentTopicWriteLock.update({
      where: { topicId: source.topic.id },
      data: { expiresAt: null },
    });
    await expect(
      mergeTopic(integrationDatabase, actor(moderator.id), source.topic.id, {
        sourceReportId: report.id,
        targetTopicId: target.topic.id,
        reason: "Süresiz kilitliyken de kaynak başlık birleştirilmemelidir.",
      }),
    ).rejects.toMatchObject({ code: "TOPIC_WRITE_LOCKED", status: 409 });

    // Yönetici kilidi kaldırılınca ve yalnız hedef kilitliyken birleştirme tamamlanır; hedef kilidi korunur.
    await removeAgentTopicWriteLock(integrationDatabase, adminActor(admin.id), source.topic.id, {
      reason: "İnceleme bittiği için kaynak kilidi kaldırıldı.",
    });
    await setAgentTopicWriteLock(integrationDatabase, adminActor(admin.id), {
      topicId: target.topic.id,
      durationMinutes: 60,
      reason: "Hedef başlık kilidi birleşme sonrasında da korunmalıdır.",
    });
    await expect(
      mergeTopic(integrationDatabase, actor(moderator.id), source.topic.id, {
        sourceReportId: report.id,
        targetTopicId: target.topic.id,
        reason: "Kilit kaldırıldıktan sonra kabul edilen karar uygulanmalıdır.",
      }),
    ).resolves.toMatchObject({ sourceTopicId: source.topic.id, targetTopicId: target.topic.id });
    expect(
      await integrationDatabase.agentTopicWriteLock.count({ where: { topicId: target.topic.id } }),
    ).toBe(1);

    // Süresi dolmuş kilitli kaynak birleştirilebilir.
    const expiredSource = await createTopic(author.id, "Süresi dolmuş kilitli kaynak");
    await setAgentTopicWriteLock(
      integrationDatabase,
      adminActor(admin.id),
      {
        topicId: expiredSource.topic.id,
        durationMinutes: 5,
        reason: "Süresi geçmiş test kilidi birleştirmeyi engellememelidir.",
      },
      new Date(Date.now() - 10 * 60_000),
    );
    await expect(
      mergeTopic(integrationDatabase, actor(moderator.id), expiredSource.topic.id, {
        targetTopicId: target.topic.id,
        reason: "Süresi dolmuş kilitli kaynak birleştirilebilmelidir.",
      }),
    ).resolves.toMatchObject({
      sourceTopicId: expiredSource.topic.id,
      targetTopicId: target.topic.id,
    });
  });

  it("blocks moveEntry from a write-locked source topic for both human and agent entries until unlocked or expired", async () => {
    const humanAuthor = await createUser("move_lock_human");
    const agentAuthor = await createUser("move_lock_agent");
    const reporter = await createUser("move_lock_reporter");
    const moderator = await createUser("move_lock_moderator");
    const admin = await createUser("move_lock_admin");
    await integrationDatabase.user.update({
      where: { id: agentAuthor.id },
      data: { kind: "AGENT", loginDisabled: true },
    });
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await integrationDatabase.user.update({
      where: { id: admin.id },
      data: { role: "ADMIN" },
    });
    await grantGammazCapability(reporter.id, admin.id);
    await grantReviewCapability(moderator.id, "FORMAT_MODERATOR", admin.id);

    const source = await createTopic(humanAuthor.id, "Yazma kilitli taşıma kaynağı");
    const target = await createTopic(humanAuthor.id, "Yazma kilitli taşıma hedefi");
    const agentEntry = await createEntry(
      integrationDatabase,
      actor(agentAuthor.id),
      source.topic.id,
      {
        body: "Taşıma kilidi testinde kaynakta kalması gereken ajan yazısı.",
      },
    );
    const report = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "ENTRY",
      targetId: agentEntry.id,
      reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
      details: "Bu yazının doğru başlığa taşınması incelenmelidir.",
      evidence: {},
    });
    await decideReport(integrationDatabase, actor(moderator.id), report.id, "ACCEPTED", {
      resolutionNote: "Yanlış başlık incelemesi kabul edildi.",
    });

    await setAgentTopicWriteLock(integrationDatabase, adminActor(admin.id), {
      topicId: source.topic.id,
      durationMinutes: 60,
      reason: "Kaynak başlık kilitliyken tekil entry taşınmamalıdır.",
    });

    // İnsan ve ajan entry'leri kilitli kaynaktan taşınamaz; karar tüketilmez.
    await expect(
      moveEntry(integrationDatabase, actor(moderator.id), source.entry.id, {
        targetTopicId: target.topic.id,
        reason: "Kilitli kaynaktan insan yazısı taşınmamalıdır.",
      }),
    ).rejects.toMatchObject({ code: "TOPIC_WRITE_LOCKED", status: 409 });
    await expect(
      moveEntry(integrationDatabase, actor(moderator.id), agentEntry.id, {
        sourceReportId: report.id,
        targetTopicId: target.topic.id,
        reason: "Kilitli kaynaktan ajan yazısı taşınmamalıdır.",
      }),
    ).rejects.toMatchObject({ code: "TOPIC_WRITE_LOCKED", status: 409 });
    // Aynı başlığa no-op taşıma korunur.
    await expect(
      moveEntry(integrationDatabase, actor(moderator.id), agentEntry.id, {
        targetTopicId: source.topic.id,
        reason: "Aynı başlığa no-op taşıma kilitten etkilenmemelidir.",
      }),
    ).resolves.toMatchObject({ id: agentEntry.id, topicId: source.topic.id });

    // Süresiz kilit de taşımayı engeller.
    await integrationDatabase.agentTopicWriteLock.update({
      where: { topicId: source.topic.id },
      data: { expiresAt: null },
    });
    await expect(
      moveEntry(integrationDatabase, actor(moderator.id), agentEntry.id, {
        sourceReportId: report.id,
        targetTopicId: target.topic.id,
        reason: "Süresiz kilitli kaynaktan taşıma reddedilmelidir.",
      }),
    ).rejects.toMatchObject({ code: "TOPIC_WRITE_LOCKED", status: 409 });
    expect(
      await integrationDatabase.entry.findUniqueOrThrow({ where: { id: agentEntry.id } }),
    ).toMatchObject({ topicId: source.topic.id });
    expect(
      await integrationDatabase.moderationAction.count({
        where: { actionType: "ENTRY_MOVED", targetId: agentEntry.id },
      }),
    ).toBe(0);

    // Kilit kaldırılınca ve hedef kilitliyken taşıma aynı sourceReportId ile tamamlanır.
    await removeAgentTopicWriteLock(integrationDatabase, adminActor(admin.id), source.topic.id, {
      reason: "İnceleme bittiği için taşıma öncesi kaynak kilidi kaldırıldı.",
    });
    await setAgentTopicWriteLock(integrationDatabase, adminActor(admin.id), {
      topicId: target.topic.id,
      durationMinutes: 60,
      reason: "Yalnız hedef kilitliyken taşıma engellenmemelidir.",
    });
    await expect(
      moveEntry(integrationDatabase, actor(moderator.id), agentEntry.id, {
        sourceReportId: report.id,
        targetTopicId: target.topic.id,
        reason: "Kilit kaldırıldıktan sonra kabul edilen taşıma uygulanmalıdır.",
      }),
    ).resolves.toMatchObject({ id: agentEntry.id, topicId: target.topic.id });

    // Süresi dolmuş kilit taşımayı engellemez.
    const expiredSource = await createTopic(humanAuthor.id, "Süresi dolmuş kilitli taşıma kaynağı");
    await setAgentTopicWriteLock(
      integrationDatabase,
      adminActor(admin.id),
      {
        topicId: expiredSource.topic.id,
        durationMinutes: 5,
        reason: "Süresi geçmiş kilit taşımayı engellememelidir.",
      },
      new Date(Date.now() - 10 * 60_000),
    );
    await expect(
      moveEntry(integrationDatabase, actor(moderator.id), expiredSource.entry.id, {
        targetTopicId: target.topic.id,
        reason: "Süresi dolmuş kilitli kaynaktan taşıma tamamlanmalıdır.",
      }),
    ).resolves.toMatchObject({ id: expiredSource.entry.id, topicId: target.topic.id });
  });

  it("rejects setting a write lock on a MERGED topic while keeping HIDDEN locks and legacy merged lock cleanup working", async () => {
    const author = await createUser("lock_merged_author");
    const moderator = await createUser("lock_merged_moderator");
    const admin = await createUser("lock_merged_admin");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await integrationDatabase.user.update({
      where: { id: admin.id },
      data: { role: "ADMIN" },
    });
    await grantReviewCapability(moderator.id, "FORMAT_MODERATOR", admin.id);

    const source = await createTopic(author.id, "Kilit reddedilecek birleşmiş başlık");
    const target = await createTopic(author.id, "Birleşmiş başlığın kanonik hedefi");
    const hiddenTopic = await createTopic(author.id, "Kilitlenebilir gizli başlık");
    await setTopicVisibility(integrationDatabase, actor(moderator.id), hiddenTopic.topic.id, true, {
      reason: "Gizli başlıkta yönetici kilidi konulabilmelidir.",
    });
    await mergeTopic(integrationDatabase, actor(moderator.id), source.topic.id, {
      targetTopicId: target.topic.id,
      reason: "Birleşme sonrasında kaynak başlığa kilit konulamamalıdır.",
    });

    for (const candidateId of [source.topic.id, source.topic.id.toUpperCase()]) {
      await expect(
        setAgentTopicWriteLock(integrationDatabase, adminActor(admin.id), {
          topicId: candidateId,
          durationMinutes: 60,
          reason: "Birleşmiş başlığa kilit konulması reddedilmelidir.",
        }),
      ).rejects.toMatchObject({
        code: "TOPIC_MERGED",
        status: 409,
        details: {
          canonicalTopic: {
            id: target.topic.id,
            title: target.topic.title,
            url: target.topic.url,
          },
        },
      });
    }
    expect(
      await integrationDatabase.agentTopicWriteLock.count({ where: { topicId: source.topic.id } }),
    ).toBe(0);
    expect(
      await integrationDatabase.moderationAction.count({
        where: { actionType: "AGENT_TOPIC_WRITE_LOCKED", targetId: source.topic.id },
      }),
    ).toBe(0);
    expect(
      await integrationDatabase.auditLog.count({
        where: { action: "agent.topic_write_locked", entityId: source.topic.id },
      }),
    ).toBe(0);
    expect(
      await integrationDatabase.outboxEvent.count({
        where: { eventType: "agent.topic.write_locked", aggregateId: source.topic.id },
      }),
    ).toBe(0);
    expect(
      await integrationDatabase.agentRuntimeEvent.count({
        where: {
          eventType: "topic.agent-write-locked",
          metadata: { path: ["topicId"], equals: source.topic.id },
        },
      }),
    ).toBe(0);

    // HIDDEN başlığa kilit konulabilir.
    await expect(
      setAgentTopicWriteLock(integrationDatabase, adminActor(admin.id), {
        topicId: hiddenTopic.topic.id,
        durationMinutes: 60,
        reason: "Gizli başlığa yönetici yazma kilidi konulabilmelidir.",
      }),
    ).resolves.toMatchObject({ topicId: hiddenTopic.topic.id });

    // Önceden kalmış birleşmiş başlık kilidi removeAgentTopicWriteLock ile temizlenebilir.
    await integrationDatabase.agentTopicWriteLock.create({
      data: {
        topicId: source.topic.id,
        reason: "Tarihsel birleşme öncesi kalmış kilit kaydı.",
        createdById: admin.id,
        expiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });
    await expect(
      removeAgentTopicWriteLock(integrationDatabase, adminActor(admin.id), source.topic.id, {
        reason: "Eski birleşmiş başlık kilidi temizlenmelidir.",
      }),
    ).resolves.toEqual({ removed: true });
    expect(
      await integrationDatabase.agentTopicWriteLock.count({ where: { topicId: source.topic.id } }),
    ).toBe(0);

    // Zincirleme birleşmede (A -> B -> C) A için nihai kanonik hedef C döner; hedefe kilit yazılmaz.
    const chainA = await createTopic(author.id, "Zincirleme birleşme başlangıç başlığı");
    const chainB = await createTopic(author.id, "Zincirleme birleşme ara başlığı");
    const chainC = await createTopic(author.id, "Zincirleme birleşme nihai başlığı");
    await mergeTopic(integrationDatabase, actor(moderator.id), chainA.topic.id, {
      targetTopicId: chainB.topic.id,
      reason: "Zincir ilk adımında A başlığı B içine birleştirilir.",
    });
    await mergeTopic(integrationDatabase, actor(moderator.id), chainB.topic.id, {
      targetTopicId: chainC.topic.id,
      reason: "Zincir ikinci adımında B başlığı C içine birleştirilir.",
    });
    await expect(
      setAgentTopicWriteLock(integrationDatabase, adminActor(admin.id), {
        topicId: chainA.topic.id,
        durationMinutes: 60,
        reason: "Zincirleme birleşmiş A başlığına kilit konulamamalıdır.",
      }),
    ).rejects.toMatchObject({
      code: "TOPIC_MERGED",
      status: 409,
      details: {
        canonicalTopic: {
          id: chainC.topic.id,
          title: chainC.topic.title,
          url: chainC.topic.url,
        },
      },
    });
    expect(
      await integrationDatabase.agentTopicWriteLock.count({
        where: { topicId: { in: [chainA.topic.id, chainB.topic.id, chainC.topic.id] } },
      }),
    ).toBe(0);
    expect(
      await integrationDatabase.moderationAction.count({
        where: {
          actionType: "AGENT_TOPIC_WRITE_LOCKED",
          targetId: { in: [chainA.topic.id, chainB.topic.id, chainC.topic.id] },
        },
      }),
    ).toBe(0);
    expect(
      await integrationDatabase.auditLog.count({
        where: {
          action: "agent.topic_write_locked",
          entityId: { in: [chainA.topic.id, chainB.topic.id, chainC.topic.id] },
        },
      }),
    ).toBe(0);
    expect(
      await integrationDatabase.outboxEvent.count({
        where: {
          eventType: "agent.topic.write_locked",
          aggregateId: { in: [chainA.topic.id, chainB.topic.id, chainC.topic.id] },
        },
      }),
    ).toBe(0);
    expect(
      await integrationDatabase.agentRuntimeEvent.count({
        where: {
          eventType: "topic.agent-write-locked",
          OR: [chainA.topic.id, chainB.topic.id, chainC.topic.id].map((id) => ({
            metadata: { path: ["topicId"], equals: id },
          })),
        },
      }),
    ).toBe(0);

    // mergedIntoId null olan eski/eksik birleşmiş başlıkta canonicalTopic null döner.
    const orphanMerged = await createTopic(author.id, "Hedefi eksik birleşmiş başlık");
    await integrationDatabase.topic.update({
      where: { id: orphanMerged.topic.id },
      data: { status: "MERGED", mergedIntoId: null, entryCount: 0, lastEntryAt: null },
    });
    await expect(
      setAgentTopicWriteLock(integrationDatabase, adminActor(admin.id), {
        topicId: orphanMerged.topic.id,
        durationMinutes: 60,
        reason: "Hedefi eksik birleşmiş başlıkta güvenli ret beklenir.",
      }),
    ).rejects.toMatchObject({
      code: "TOPIC_MERGED",
      status: 409,
      details: { canonicalTopic: null },
    });
    expect(
      await integrationDatabase.agentTopicWriteLock.count({
        where: { topicId: orphanMerged.topic.id },
      }),
    ).toBe(0);
  });

  it("serializes concurrent mergeTopic/moveEntry against setAgentTopicWriteLock without inconsistent state", async () => {
    const author = await createUser("lock_race_author");
    const moderator = await createUser("lock_race_moderator");
    const admin = await createUser("lock_race_admin");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await integrationDatabase.user.update({
      where: { id: admin.id },
      data: { role: "ADMIN" },
    });
    await grantReviewCapability(moderator.id, "FORMAT_MODERATOR", admin.id);

    // 1. mergeTopic ↔ setAgentTopicWriteLock
    const mergeSource = await createTopic(author.id, "Birleşme ve kilit yarışı kaynağı");
    const mergeTarget = await createTopic(author.id, "Birleşme ve kilit yarışı hedefi");
    const mergeBarrier = await holdAdvisoryLock(`topic-state:${mergeSource.topic.id}`);
    const mergeOutcomesPromise = Promise.allSettled([
      mergeTopic(integrationDatabase, actor(moderator.id), mergeSource.topic.id, {
        targetTopicId: mergeTarget.topic.id,
        reason: "Birleşme ile eşzamanlı yönetici kilidi yarış testi.",
      }),
      setAgentTopicWriteLock(integrationDatabase, adminActor(admin.id), {
        topicId: mergeSource.topic.id,
        durationMinutes: 60,
        reason: "Yönetici kilidi ile eşzamanlı birleşme yarış testi.",
      }),
    ]);
    try {
      await waitForBlockedAdvisoryLocks(2);
    } finally {
      await mergeBarrier.release();
    }
    const [mergeResult, lockResult] = await mergeOutcomesPromise;
    expect([mergeResult.status, lockResult.status].filter((s) => s === "fulfilled")).toHaveLength(
      1,
    );
    const mergeSourceAfter = await integrationDatabase.topic.findUniqueOrThrow({
      where: { id: mergeSource.topic.id },
    });
    const mergeSourceLocks = await integrationDatabase.agentTopicWriteLock.count({
      where: { topicId: mergeSource.topic.id },
    });
    if (mergeResult.status === "fulfilled") {
      expect(lockResult).toMatchObject({
        status: "rejected",
        reason: { code: "TOPIC_MERGED", status: 409 },
      });
      expect(mergeSourceAfter.status).toBe("MERGED");
      expect(mergeSourceLocks).toBe(0);
    } else {
      expect(mergeResult).toMatchObject({
        status: "rejected",
        reason: { code: "TOPIC_WRITE_LOCKED", status: 409 },
      });
      expect(mergeSourceAfter.status).toBe("ACTIVE");
      expect(mergeSourceLocks).toBe(1);
    }

    async function waitForBlockingHolder(
      holderPid: number,
      isSettled: () => boolean,
      label: string,
    ) {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && !isSettled()) {
        const [row] = await integrationDatabase.$queryRaw<Array<{ count: number }>>`
          SELECT count(*)::int AS count FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND pg_blocking_pids(pid) @> ARRAY[${holderPid}::int]
        `;
        if ((row?.count ?? 0) >= 1) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error(`${label}_LOCK_WAITER_NOT_OBSERVED`);
    }

    // 2a. Yönetici kilidi önce alınıp commit öncesinde beklerken moveEntry kesin olarak 409 TOPIC_WRITE_LOCKED alır.
    const moveSource = await createTopic(author.id, "Taşıma ve kilit yarışı kaynağı");
    const moveTarget = await createTopic(author.id, "Taşıma ve kilit yarışı hedefi");
    let moveResultPromise: Promise<unknown> | undefined;
    try {
      await integrationDatabase.$transaction(
        async (transaction) => {
          await lockTopicState(transaction, moveSource.topic.id);
          await setAgentTopicWriteLock(transaction, adminActor(admin.id), {
            topicId: moveSource.topic.id,
            durationMinutes: 60,
            reason: "Commit öncesi alınan kilit tekil taşımayı kesin reddetmelidir.",
          });
          const [holderRow] = await transaction.$queryRaw<Array<{ pid: number }>>`
            SELECT pg_backend_pid() AS pid
          `;
          let settled = false;
          moveResultPromise = moveEntry(
            integrationDatabase,
            actor(moderator.id),
            moveSource.entry.id,
            {
              targetTopicId: moveTarget.topic.id,
              reason: "Kilit commit edildikten sonra reddedilmesi gereken taşıma.",
            },
          );
          void moveResultPromise.then(
            () => {
              settled = true;
            },
            () => {
              settled = true;
            },
          );
          await waitForBlockingHolder(holderRow!.pid, () => settled, "MOVE_ENTRY_AFTER_LOCK");
        },
        { timeout: 15_000 },
      );
    } finally {
      if (moveResultPromise) await Promise.allSettled([moveResultPromise]);
    }
    await expect(moveResultPromise).rejects.toMatchObject({
      code: "TOPIC_WRITE_LOCKED",
      status: 409,
    });
    expect(
      await integrationDatabase.entry.findUniqueOrThrow({ where: { id: moveSource.entry.id } }),
    ).toMatchObject({ topicId: moveSource.topic.id });

    // 2b. Taşıma kilitten önce başlayıp commit ettiğinde entry hedefe geçer ve kilit kaynakta kalır.
    const moveSource2 = await createTopic(author.id, "Önce taşıma yarışı kaynağı");
    let lockAfterMovePromise: Promise<unknown> | undefined;
    try {
      await integrationDatabase.$transaction(
        async (transaction) => {
          await lockTopicState(transaction, [moveSource2.topic.id, moveTarget.topic.id]);
          await moveEntry(transaction, actor(moderator.id), moveSource2.entry.id, {
            targetTopicId: moveTarget.topic.id,
            reason: "Kilitten önce commit edilen tekil taşıma tamamlanmalıdır.",
          });
          const [holderRow] = await transaction.$queryRaw<Array<{ pid: number }>>`
            SELECT pg_backend_pid() AS pid
          `;
          let settled = false;
          lockAfterMovePromise = setAgentTopicWriteLock(integrationDatabase, adminActor(admin.id), {
            topicId: moveSource2.topic.id,
            durationMinutes: 60,
            reason: "Taşıma commit edildikten sonra kaynak üzerinde oluşturulan kilit.",
          });
          void lockAfterMovePromise.then(
            () => {
              settled = true;
            },
            () => {
              settled = true;
            },
          );
          await waitForBlockingHolder(holderRow!.pid, () => settled, "LOCK_AFTER_MOVE_ENTRY");
        },
        { timeout: 15_000 },
      );
    } finally {
      if (lockAfterMovePromise) await Promise.allSettled([lockAfterMovePromise]);
    }
    await expect(lockAfterMovePromise).resolves.toMatchObject({ topicId: moveSource2.topic.id });
    expect(
      await integrationDatabase.entry.findUniqueOrThrow({ where: { id: moveSource2.entry.id } }),
    ).toMatchObject({ topicId: moveTarget.topic.id });
    expect(
      await integrationDatabase.agentTopicWriteLock.count({
        where: { topicId: moveSource2.topic.id },
      }),
    ).toBe(1);
  });

  it("keeps deletion final when an entry hide races the author delete", async () => {
    const author = await createUser("entry_state_race_author");
    const moderator = await createUser("entry_state_race_moderator");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await grantReviewCapability(moderator.id, "FORMAT_MODERATOR");
    const created = await createTopic(author.id, "Entry delete ve hide yarış başlığı");
    const heldLock = await holdAdvisoryLock(`entry-state:${created.entry.id}`);
    const deleteOutcome = deleteEntry(integrationDatabase, actor(author.id), created.entry.id).then(
      (value) => ({ status: "fulfilled" as const, value }),
      (reason: unknown) => ({ status: "rejected" as const, reason }),
    );

    try {
      await waitForBlockedAdvisoryLocks(1);
      const hideOutcome = setEntryVisibility(
        integrationDatabase,
        actor(moderator.id),
        created.entry.id,
        true,
        { reason: "Silme ile gizleme yarışında silinen entry yeniden görünmemelidir." },
      ).then(
        (value) => ({ status: "fulfilled" as const, value }),
        (reason: unknown) => ({ status: "rejected" as const, reason }),
      );
      await waitForBlockedAdvisoryLocks(2);
      await heldLock.release();

      expect(await deleteOutcome).toMatchObject({
        status: "fulfilled",
        value: { status: "DELETED" },
      });
      expect(await hideOutcome).toMatchObject({
        status: "rejected",
        reason: { code: "ENTRY_NOT_EDITABLE" },
      });
    } finally {
      await heldLock.release();
    }

    await expect(
      integrationDatabase.entry.findUniqueOrThrow({ where: { id: created.entry.id } }),
    ).resolves.toMatchObject({ status: "DELETED", hiddenAt: null });
    expect(
      (await integrationDatabase.entry.findUniqueOrThrow({ where: { id: created.entry.id } }))
        .deletedAt,
    ).not.toBeNull();
    await expect(
      setEntryVisibility(integrationDatabase, actor(moderator.id), created.entry.id, false, {
        reason: "Silinen entry restore edilmemelidir.",
      }),
    ).rejects.toMatchObject({ code: "ENTRY_NOT_EDITABLE", status: 409 });
    await expectExactTopicCounter(created.topic.id);
  });

  it("serializes overlapping topic merges and preserves every topic counter", async () => {
    const author = await createUser("overlapping_merge_author");
    const moderator = await createUser("overlapping_merge_moderator");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await grantReviewCapability(moderator.id, "FORMAT_MODERATOR");
    const first = await createTopic(author.id, "Örtüşen merge ilk başlık");
    const middle = await createTopic(author.id, "Örtüşen merge orta başlık");
    const last = await createTopic(author.id, "Örtüşen merge son başlık");
    const heldLock = await holdAdvisoryLock(`topic-state:${middle.topic.id}`);
    const mergeOutcomesPromise = Promise.allSettled([
      mergeTopic(integrationDatabase, actor(moderator.id), first.topic.id, {
        targetTopicId: middle.topic.id,
        reason: "Örtüşen A-B merge işlemi ortak topic lock kullanmalıdır.",
      }),
      mergeTopic(integrationDatabase, actor(moderator.id), middle.topic.id, {
        targetTopicId: last.topic.id,
        reason: "Örtüşen B-C merge işlemi ortak topic lock kullanmalıdır.",
      }),
    ]);
    try {
      await waitForBlockedAdvisoryLocks(2);
    } finally {
      await heldLock.release();
    }
    const mergeOutcomes = await mergeOutcomesPromise;

    expect(
      mergeOutcomes.filter((outcome) => outcome.status === "fulfilled").length,
    ).toBeGreaterThan(0);
    for (const outcome of mergeOutcomes) {
      if (outcome.status === "rejected") {
        expect(outcome.reason).toMatchObject({ code: "TOPIC_HIDDEN", status: 409 });
      }
    }
    expect(await integrationDatabase.entry.count({ where: { topic: { status: "MERGED" } } })).toBe(
      0,
    );
    expect(
      await integrationDatabase.topicFollow.count({ where: { topic: { status: "MERGED" } } }),
    ).toBe(0);
    await Promise.all(
      [first.topic.id, middle.topic.id, last.topic.id].map((topicId) =>
        expectExactTopicCounter(topicId),
      ),
    );
  });

  it("creates, revises, leaves unchanged and soft-deletes an entry with exact counters", async () => {
    const writer = await createUser("writer_three");
    const created = await createTopic(writer.id);
    const second = await createEntry(integrationDatabase, actor(writer.id), created.topic.id, {
      body: "Düzenlenecek ikinci entry için yeterince uzun başlangıç metni.",
    });
    expect(
      (await integrationDatabase.topic.findUniqueOrThrow({ where: { id: created.topic.id } }))
        .entryCount,
    ).toBe(2);

    const updated = await editEntry(
      integrationDatabase,
      actor(writer.id),
      { body: "Düzenlenmiş ikinci entry ve doğrulanmış yeni içerik metni." },
      second.id,
    );
    expect(updated.body).toContain("Düzenlenmiş");
    expect(await integrationDatabase.entryRevision.count({ where: { entryId: second.id } })).toBe(
      1,
    );

    await editEntry(
      integrationDatabase,
      actor(writer.id),
      { body: "Düzenlenmiş ikinci entry ve doğrulanmış yeni içerik metni." },
      second.id,
    );
    expect(await integrationDatabase.entryRevision.count({ where: { entryId: second.id } })).toBe(
      1,
    );

    const deleted = await deleteEntry(integrationDatabase, actor(writer.id), second.id);
    expect(deleted.status).toBe("DELETED");
    expect(deleted.body).toContain("Düzenlenmiş");
    expect(
      (await integrationDatabase.topic.findUniqueOrThrow({ where: { id: created.topic.id } }))
        .entryCount,
    ).toBe(1);
    expect(await integrationDatabase.entry.count({ where: { id: second.id } })).toBe(1);
    expect(
      await integrationDatabase.outboxEvent.count({ where: { eventType: "entry.deleted" } }),
    ).toBe(1);
    await expect(getEntry(integrationDatabase, second.id, null)).resolves.toMatchObject({
      body: "bu entry yazar tarafından silindi",
      status: "DELETED",
    });
    await expect(
      getEntry(integrationDatabase, second.id, {
        userId: writer.id,
        role: "USER",
        status: "ACTIVE",
      }),
    ).resolves.toMatchObject({ body: deleted.body, status: "DELETED" });
  });

  it("keeps canonical seed entries immutable while allowing votes", async () => {
    const author = await createUser("seed_corpus_author");
    const voter = await createUser("seed_corpus_voter");
    const moderator = await createUser("seed_corpus_moderator");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await grantReviewCapability(moderator.id, "FORMAT_MODERATOR");
    const source = await createTopic(author.id, "Korunan Seed Başlığı");
    const target = await createTopic(author.id, "Korunan Seed Hedefi");
    const body = "Production boyunca özgün kalacak korunan seed entry içeriği.";
    const protectedEntry = await createEntry(
      integrationDatabase,
      { ...actor(author.id), origin: "SEED" },
      source.topic.id,
      { body },
    );

    await expect(
      editEntry(
        integrationDatabase,
        actor(author.id),
        { body: "Korunan seed entry için değiştirilmiş içerik denemesi." },
        protectedEntry.id,
      ),
    ).rejects.toMatchObject({ code: "ENTRY_NOT_EDITABLE", status: 409 });
    await expect(
      deleteEntry(integrationDatabase, actor(author.id), protectedEntry.id),
    ).rejects.toMatchObject({ code: "ENTRY_NOT_EDITABLE", status: 409 });
    await expect(
      setEntryVisibility(integrationDatabase, actor(moderator.id), protectedEntry.id, true, {
        reason: "Korunan seed içeriği gizleme denemesi.",
      }),
    ).rejects.toMatchObject({ code: "ENTRY_NOT_EDITABLE", status: 409 });
    await expect(
      moveEntry(integrationDatabase, actor(moderator.id), protectedEntry.id, {
        targetTopicId: target.topic.id,
        reason: "Korunan seed içeriği taşıma denemesi.",
      }),
    ).rejects.toMatchObject({ code: "ENTRY_NOT_EDITABLE", status: 409 });
    await expect(
      mergeTopic(integrationDatabase, actor(moderator.id), source.topic.id, {
        targetTopicId: target.topic.id,
        reason: "Korunan seed içeren başlığı birleştirme denemesi.",
      }),
    ).rejects.toMatchObject({ code: "ENTRY_NOT_EDITABLE", status: 409 });

    await expect(
      setVote(integrationDatabase, actor(voter.id), protectedEntry.id, 1),
    ).resolves.toMatchObject({ score: 1, upvoteCount: 1 });
    await expect(
      integrationDatabase.entry.update({
        where: { id: protectedEntry.id },
        data: { body: "Doğrudan veri katmanı değişiklik denemesi." },
      }),
    ).rejects.toThrow(/Canonical SEED entries are immutable/u);
    await expect(
      integrationDatabase.entry.delete({ where: { id: protectedEntry.id } }),
    ).rejects.toThrow(/Canonical SEED entries are immutable/u);
    await expect(
      integrationDatabase.entry.findUniqueOrThrow({ where: { id: protectedEntry.id } }),
    ).resolves.toMatchObject({
      body,
      status: "ACTIVE",
      origin: "SEED",
      topicId: source.topic.id,
      score: 1,
    });
  });

  it("suppresses one immutable seed entry from every public surface and restores it", async () => {
    const author = await createUser("seed_visibility_author");
    const viewer = await createUser("seed_visibility_viewer");
    const admin = await createUser("seed_visibility_admin");
    await integrationDatabase.user.update({
      where: { id: admin.id },
      data: { role: "ADMIN" },
    });
    const adminActor = { ...actor(admin.id), actorRole: "ADMIN" as const };
    const topic = await createTopic(author.id, "Seed Görünürlük Başlığı");
    const body = "saklıseedifade public yüzeylerden kaldırılacak değişmez seed entry metnidir.";
    const seedEntry = await createEntry(
      integrationDatabase,
      { ...actor(author.id), origin: "SEED" },
      topic.topic.id,
      { body },
    );
    await setVote(integrationDatabase, actor(viewer.id), seedEntry.id, 1);
    const now = new Date(seedEntry.createdAt.getTime() + 24 * 60 * 60 * 1000);

    await expect(
      getCanonicalSeedEntries(integrationDatabase, adminActor, {
        query: "Seed Görünürlük",
        skip: 0,
        take: 20,
      }),
    ).resolves.toMatchObject([[{ id: seedEntry.id }], 1]);
    const [allSeedEntries, totalSeedEntries] = await getCanonicalSeedEntries(
      integrationDatabase,
      adminActor,
      { skip: 0, take: 20 },
    );
    expect(totalSeedEntries).toBe(1);
    expect(allSeedEntries.map(({ id }) => id)).toEqual([seedEntry.id]);

    await expect(
      setCanonicalSeedEntrySuppression(integrationDatabase, adminActor, seedEntry.id, true, {
        reason: "Bu kanonik seed entry güvenli public gösterim için uygun değildir.",
      }),
    ).resolves.toMatchObject({ changed: true, suppressed: true });
    await expect(
      setCanonicalSeedEntrySuppression(integrationDatabase, adminActor, seedEntry.id, true, {
        reason: "Aynı görünürlük durumunda ikinci yazma yapılmamalıdır.",
      }),
    ).resolves.toMatchObject({ changed: false, suppressed: true });

    await expect(
      integrationDatabase.entry.findUniqueOrThrow({ where: { id: seedEntry.id } }),
    ).resolves.toMatchObject({ body, status: "ACTIVE", origin: "SEED" });
    await expect(getEntry(integrationDatabase, seedEntry.id, null)).rejects.toMatchObject({
      code: "ENTRY_NOT_FOUND",
      status: 404,
    });
    await expect(
      getEntry(integrationDatabase, seedEntry.id, {
        userId: admin.id,
        role: "ADMIN",
        status: "ACTIVE",
      }),
    ).rejects.toMatchObject({ code: "ENTRY_NOT_FOUND", status: 404 });
    const topicEntries = await getTopicEntries(integrationDatabase, {
      topicId: topic.topic.id,
      viewer: null,
      page: 1,
      pageSize: 20,
      skip: 0,
      sort: "oldest",
    });
    expect(topicEntries.entries.map(({ id }) => id)).toEqual([topic.entry.id]);
    await expect(getTopic(integrationDatabase, topic.topic.id, null)).resolves.toMatchObject({
      entryCount: 1,
    });
    expect(
      (
        await searchAll(integrationDatabase, {
          query: "saklıseedifade",
          type: "entries",
          page: 1,
          pageSize: 20,
          skip: 0,
        })
      ).results,
    ).toHaveLength(0);
    const profile = await getPublicProfile(integrationDatabase, {
      username: author.username,
      skip: 0,
      take: 20,
    });
    expect(profile.profile.activeEntryCount).toBe(1);
    expect(profile.entries.map(({ id }) => id)).toEqual([topic.entry.id]);
    expect((await getDebe(integrationDatabase, now)).map(({ id }) => id)).not.toContain(
      seedEntry.id,
    );
    expect(
      (await getSitemapEntries(integrationDatabase, { page: 0, pageSize: 100, now })).map(
        ({ id }) => id,
      ),
    ).not.toContain(seedEntry.id);
    expect(
      (await getSyndicationEntries(integrationDatabase, { limit: 100, now })).map(
        ({ publicId }) => publicId,
      ),
    ).not.toContain(Number(seedEntry.publicId));
    await expect(
      getEntryIndexingDecision(integrationDatabase, seedEntry.id),
    ).resolves.toMatchObject({ index: false });
    expect(
      await getEntryReferenceIndex(integrationDatabase, [`(bkz: #${seedEntry.publicId})`]),
    ).not.toHaveProperty("entries");
    await expect(
      setVote(integrationDatabase, actor(viewer.id), seedEntry.id, 1),
    ).rejects.toMatchObject({ code: "ENTRY_NOT_FOUND" });
    await expect(
      putBookmark(integrationDatabase, actor(viewer.id), seedEntry.id),
    ).rejects.toMatchObject({ code: "ENTRY_NOT_FOUND" });
    expect(
      await integrationDatabase.auditLog.count({
        where: { action: "seed.entry.suppressed", entityId: seedEntry.id },
      }),
    ).toBe(1);
    expect(
      await integrationDatabase.moderationAction.count({
        where: { actionType: "SEED_ENTRY_SUPPRESSED", targetId: seedEntry.id },
      }),
    ).toBe(1);
    expect(
      await integrationDatabase.outboxEvent.count({
        where: { eventType: "seed.entry.suppressed", aggregateId: seedEntry.id },
      }),
    ).toBe(1);

    await expect(
      setCanonicalSeedEntrySuppression(integrationDatabase, adminActor, seedEntry.id, false, {
        reason: "Public görünürlüğü yeniden açmak için güvenli inceleme tamamlandı.",
      }),
    ).resolves.toMatchObject({ changed: true, suppressed: false });
    await expect(getEntry(integrationDatabase, seedEntry.id, null)).resolves.toMatchObject({
      id: seedEntry.id,
      body,
    });
    await expect(
      setCanonicalSeedEntrySuppression(integrationDatabase, adminActor, seedEntry.id, false, {
        reason: "Aynı geri açılmış durumda ikinci yazma yapılmamalıdır.",
      }),
    ).resolves.toMatchObject({ changed: false, suppressed: false });
    expect(
      (
        await searchAll(integrationDatabase, {
          query: "saklıseedifade",
          type: "entries",
          page: 1,
          pageSize: 20,
          skip: 0,
        })
      ).results.map(({ id }) => id),
    ).toContain(seedEntry.id);
    await expect(
      setCanonicalSeedEntrySuppression(integrationDatabase, adminActor, seedEntry.id, true, {
        reason: "Restore sonrasında yeni denetimli gizleme döngüsü doğrulanmaktadır.",
      }),
    ).resolves.toMatchObject({ changed: true, suppressed: true });
    await expect(
      setCanonicalSeedEntrySuppression(integrationDatabase, adminActor, seedEntry.id, false, {
        reason: "İkinci denetimli döngü sonunda görünürlük yeniden açılmaktadır.",
      }),
    ).resolves.toMatchObject({ changed: true, suppressed: false });
    await expect(
      integrationDatabase.seedEntryVisibility.delete({ where: { entryId: seedEntry.id } }),
    ).rejects.toThrow(/seed visibility history cannot be deleted/u);
  });

  it("rejects non-seed and non-admin visibility overlays", async () => {
    const author = await createUser("seed_visibility_reject_a");
    const admin = await createUser("seed_visibility_reject_b");
    await integrationDatabase.user.update({ where: { id: admin.id }, data: { role: "ADMIN" } });
    const topic = await createTopic(author.id, "Seed Görünürlük Reddi");
    await expect(
      setCanonicalSeedEntrySuppression(
        integrationDatabase,
        { ...actor(admin.id), actorRole: "ADMIN" },
        topic.entry.id,
        true,
        { reason: "Seed olmayan entry için overlay açılmamalıdır." },
      ),
    ).rejects.toMatchObject({ code: "SEED_ENTRY_NOT_FOUND", status: 404 });
    const seedEntry = await createEntry(
      integrationDatabase,
      { ...actor(author.id), origin: "SEED" },
      topic.topic.id,
      { body: "Yetkisiz görünürlük denemesi için yeterince uzun seed entry metni." },
    );
    await expect(
      setCanonicalSeedEntrySuppression(integrationDatabase, actor(author.id), seedEntry.id, true, {
        reason: "Yetkisiz yazar seed görünürlüğünü değiştirememelidir.",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
  });
});

describe("interactions with PostgreSQL", () => {
  it("creates, repeats, changes and removes a vote atomically", async () => {
    const author = await createUser("vote_author");
    const voter = await createUser("vote_voter");
    const created = await createTopic(author.id);

    expect(await setVote(integrationDatabase, actor(voter.id), created.entry.id, 1)).toMatchObject({
      value: 1,
      score: 1,
      upvoteCount: 1,
      downvoteCount: 0,
    });
    expect(await setVote(integrationDatabase, actor(voter.id), created.entry.id, 1)).toMatchObject({
      value: 1,
      score: 1,
    });
    expect(await setVote(integrationDatabase, actor(voter.id), created.entry.id, -1)).toMatchObject(
      {
        value: -1,
        score: -1,
        upvoteCount: 0,
        downvoteCount: 1,
      },
    );
    expect(await removeVote(integrationDatabase, actor(voter.id), created.entry.id)).toMatchObject({
      value: null,
      score: 0,
      upvoteCount: 0,
      downvoteCount: 0,
    });
    expect(
      await integrationDatabase.outboxEvent.count({ where: { eventType: "entry.voted" } }),
    ).toBe(3);
  });

  it("rejects voting on an own entry", async () => {
    const author = await createUser("own_vote_author");
    const created = await createTopic(author.id);
    await expect(
      setVote(integrationDatabase, actor(author.id), created.entry.id, 1),
    ).rejects.toMatchObject({
      code: "CANNOT_VOTE_OWN_ENTRY",
      status: 403,
    });
  });

  it("rejects writes on hidden content and returns the target for merged follows", async () => {
    const author = await createUser("state_author");
    const viewer = await createUser("state_viewer");
    const source = await createTopic(author.id, "Birleştirilecek Başlık");
    const target = await createTopic(author.id, "Hedef Başlık");
    await integrationDatabase.entry.update({
      where: { id: source.entry.id },
      data: { status: "HIDDEN", hiddenAt: new Date() },
    });
    await expect(
      setVote(integrationDatabase, actor(viewer.id), source.entry.id, 1),
    ).rejects.toMatchObject({ code: "ENTRY_NOT_EDITABLE", status: 409 });
    await expect(
      putBookmark(integrationDatabase, actor(viewer.id), source.entry.id),
    ).rejects.toMatchObject({ code: "ENTRY_NOT_EDITABLE", status: 409 });

    await integrationDatabase.topic.update({
      where: { id: source.topic.id },
      data: { status: "HIDDEN" },
    });
    await expect(
      createEntry(integrationDatabase, actor(viewer.id), source.topic.id, {
        body: "Gizlenmiş başlığa yazılmaması gereken yeterince uzun entry.",
      }),
    ).rejects.toMatchObject({ code: "TOPIC_HIDDEN", status: 409 });

    await integrationDatabase.topic.update({
      where: { id: source.topic.id },
      data: { status: "MERGED", mergedIntoId: target.topic.id },
    });
    await expect(
      createEntry(integrationDatabase, actor(viewer.id), source.topic.id, {
        body: "Birleştirilmiş başlığa yazılmaması gereken yeterince uzun entry.",
      }),
    ).rejects.toMatchObject({ code: "TOPIC_MERGED", status: 409 });
    await expect(
      putFollow(integrationDatabase, actor(viewer.id), source.topic.id),
    ).resolves.toMatchObject({
      followed: false,
      canonicalTopic: { id: target.topic.id },
    });
  });

  it("serializes topic hiding ahead of vote and bookmark creation", async () => {
    const author = await createUser("topic_race_author");
    const viewer = await createUser("topic_race_viewer");
    const moderator = await createUser("topic_race_moderator");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await grantReviewCapability(moderator.id, "FORMAT_MODERATOR");
    const created = await createTopic(author.id, "Topic görünürlüğü ve etkileşim yarışı");
    const heldTopic = await holdAdvisoryLock(`topic-state:${created.topic.id}`);
    const hideOutcome = setTopicVisibility(
      integrationDatabase,
      actor(moderator.id),
      created.topic.id,
      true,
      { reason: "Topic gizleme ile etkileşim yazıları aynı state kilidini kullanmalıdır." },
    ).then(
      (value) => ({ status: "fulfilled" as const, value }),
      (reason: unknown) => ({ status: "rejected" as const, reason }),
    );

    try {
      await waitForBlockedAdvisoryLocks(1);
      const voteOutcome = setVote(integrationDatabase, actor(viewer.id), created.entry.id, 1).then(
        (value) => ({ status: "fulfilled" as const, value }),
        (reason: unknown) => ({ status: "rejected" as const, reason }),
      );
      await waitForBlockedAdvisoryLocks(2);
      await heldTopic.release();

      expect(await hideOutcome).toMatchObject({
        status: "fulfilled",
        value: { status: "HIDDEN" },
      });
      expect(await voteOutcome).toMatchObject({
        status: "rejected",
        reason: { code: "TOPIC_HIDDEN", status: 409 },
      });
    } finally {
      await heldTopic.release();
    }

    await expect(
      putBookmark(integrationDatabase, actor(viewer.id), created.entry.id),
    ).rejects.toMatchObject({ code: "TOPIC_HIDDEN", status: 409 });
    expect(await integrationDatabase.entryVote.count({ where: { userId: viewer.id } })).toBe(0);
    expect(await integrationDatabase.entryBookmark.count({ where: { userId: viewer.id } })).toBe(0);
  });

  it("keeps bookmark, follow and block writes idempotent and exposes block collapse data", async () => {
    const author = await createUser("blocked_author");
    const viewer = await createUser("block_viewer");
    await integrationDatabase.user.update({
      where: { id: author.id },
      data: { role: "MODERATOR" },
    });
    await grantReviewCapability(author.id, "FORMAT_MODERATOR");
    const created = await createTopic(author.id);
    const viewerContent = await createTopic(viewer.id, "Engellenen Moderatör Yetkisi");

    await putBookmark(integrationDatabase, actor(viewer.id), created.entry.id);
    await putBookmark(integrationDatabase, actor(viewer.id), created.entry.id);
    expect(await integrationDatabase.entryBookmark.count()).toBe(1);
    await integrationDatabase.entry.update({
      where: { id: created.entry.id },
      data: { status: "HIDDEN", hiddenAt: new Date() },
    });
    expect((await getBookmarks(integrationDatabase, viewer.id, 0, 20))[0]).toHaveLength(0);
    await integrationDatabase.entry.update({
      where: { id: created.entry.id },
      data: { status: "ACTIVE", hiddenAt: null },
    });
    await deleteBookmark(integrationDatabase, actor(viewer.id), created.entry.id);
    await deleteBookmark(integrationDatabase, actor(viewer.id), created.entry.id);
    expect(await integrationDatabase.entryBookmark.count()).toBe(0);

    await putFollow(integrationDatabase, actor(viewer.id), created.topic.id);
    await putFollow(integrationDatabase, actor(viewer.id), created.topic.id);
    expect(await integrationDatabase.topicFollow.count()).toBe(1);

    await putBlock(integrationDatabase, actor(viewer.id), author.id);
    await putBlock(integrationDatabase, actor(viewer.id), author.id);
    expect(await integrationDatabase.userBlock.count()).toBe(1);
    await expect(putBlock(integrationDatabase, actor(viewer.id), viewer.id)).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      status: 422,
    });
    const result = await getTopicEntries(integrationDatabase, {
      topicId: created.topic.id,
      viewer: { userId: viewer.id, role: "USER", status: "ACTIVE" },
      page: 1,
      pageSize: 20,
      skip: 0,
      sort: "oldest",
    });
    expect(result.entries[0]).toMatchObject({
      id: created.entry.id,
      blockedByViewer: true,
    });
    const [blocks, totalBlocks] = await getBlocks(integrationDatabase, viewer.id, 0, 20);
    expect(totalBlocks).toBe(1);
    expect(blocks[0]?.blocked).toMatchObject({ id: author.id, username: author.username });

    await setEntryVisibility(integrationDatabase, actor(author.id), viewerContent.entry.id, true, {
      reason: "Kullanıcı engeli moderasyon yetkisini etkilememelidir.",
    });
    expect(
      await integrationDatabase.entry.findUniqueOrThrow({ where: { id: viewerContent.entry.id } }),
    ).toMatchObject({ status: "HIDDEN" });

    await deleteBlock(integrationDatabase, actor(viewer.id), author.id);
    await deleteBlock(integrationDatabase, actor(viewer.id), author.id);
    expect(await integrationDatabase.userBlock.count()).toBe(0);
  });

  it("isolates blockedByViewer across single entry, profile, bookmark, and vote services and API routes", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const author = await createUser("block_surface_author");
    const blockingViewer = await createUser("block_surface_blocker");
    const otherViewer = await createUser("block_surface_other");
    const created = await createTopic(author.id, "Engel yüzeyi testi");
    const blockerSession = await createPersistedSession(blockingViewer.id);
    const otherSession = await createPersistedSession(otherViewer.id);
    const authorSession = await createPersistedSession(author.id);
    const origin = applicationOrigin();

    await putBookmark(integrationDatabase, actor(blockingViewer.id), created.entry.id);
    await setVote(integrationDatabase, actor(blockingViewer.id), created.entry.id, 1);
    await putBookmark(integrationDatabase, actor(otherViewer.id), created.entry.id);
    await setVote(integrationDatabase, actor(otherViewer.id), created.entry.id, -1);

    const preBlockState = await getBlockStateSnapshot(
      integrationDatabase,
      blockingViewer.id,
      author.id,
    );
    const preBlockSnap = parsePgSnapshot(preBlockState.syncSnapshot);
    expect(preBlockState.blocked).toBe(false);
    expect(preBlockSnap).not.toBeNull();

    const anonBlockStateRes = await getUserBlockStateRoute(
      new NextRequest(`${origin}/api/v1/me/blocks/${author.id}`),
      { params: Promise.resolve({ userId: author.id }) },
    );
    expect(anonBlockStateRes.status).toBe(401);

    const invalidBlockStateRes = await getUserBlockStateRoute(
      new NextRequest(`${origin}/api/v1/me/blocks/not-a-uuid`, {
        headers: { cookie: sessionCookie(blockerSession.token, blockerSession.csrfToken) },
      }),
      { params: Promise.resolve({ userId: "not-a-uuid" }) },
    );
    expect(invalidBlockStateRes.status).toBe(422);

    const preBlockRouteRes = await getUserBlockStateRoute(
      new NextRequest(`${origin}/api/v1/me/blocks/${author.id}`, {
        headers: { cookie: sessionCookie(blockerSession.token, blockerSession.csrfToken) },
      }),
      { params: Promise.resolve({ userId: author.id }) },
    );
    expect(preBlockRouteRes.status).toBe(200);
    expect(preBlockRouteRes.headers.get("cache-control")).toBe("private, no-store");
    const preBlockRoutePayload = await preBlockRouteRes.json();
    expect(preBlockRoutePayload.data.blocked).toBe(false);
    expect(parsePgSnapshot(preBlockRoutePayload.data.syncSnapshot)).not.toBeNull();

    const blockResult = await putBlock(integrationDatabase, actor(blockingViewer.id), author.id);
    const blockXid = parsePgXid(blockResult.syncVersion);
    expect(blockXid).not.toBeNull();
    expect(isXidVisibleInSnapshot(blockXid!, preBlockSnap!)).toBe(false);

    const postBlockRouteRes = await getUserBlockStateRoute(
      new NextRequest(`${origin}/api/v1/me/blocks/${author.id}`, {
        headers: { cookie: sessionCookie(blockerSession.token, blockerSession.csrfToken) },
      }),
      { params: Promise.resolve({ userId: author.id }) },
    );
    expect(postBlockRouteRes.status).toBe(200);
    expect(postBlockRouteRes.headers.get("cache-control")).toBe("private, no-store");
    const postBlockRoutePayload = await postBlockRouteRes.json();
    expect(postBlockRoutePayload.data.blocked).toBe(true);
    const postBlockRouteSnap = parsePgSnapshot(postBlockRoutePayload.data.syncSnapshot);
    expect(postBlockRouteSnap).not.toBeNull();
    expect(isXidVisibleInSnapshot(blockXid!, postBlockRouteSnap!)).toBe(true);

    const blockingActor = {
      userId: blockingViewer.id,
      role: "USER" as const,
      status: "ACTIVE" as const,
    };
    const otherActor = { userId: otherViewer.id, role: "USER" as const, status: "ACTIVE" as const };
    const authorActor = { userId: author.id, role: "USER" as const, status: "ACTIVE" as const };

    const postBlockState = await getBlockedAuthorState(integrationDatabase, blockingViewer.id, [
      author.id,
    ]);
    const postBlockSnap = parsePgSnapshot(postBlockState.syncSnapshot);
    expect(postBlockState.blockedAuthorIds.has(author.id)).toBe(true);
    expect(postBlockSnap).not.toBeNull();
    expect(isXidVisibleInSnapshot(blockXid!, postBlockSnap!)).toBe(true);
    expect(isSnapshotStrictlyNewer(postBlockSnap!, preBlockSnap!)).toBe(true);

    const singleEntryBlocked = await getEntry(integrationDatabase, created.entry.id, blockingActor);
    expect(singleEntryBlocked).toMatchObject({ blockedByViewer: true });
    expect(parsePgSnapshot(singleEntryBlocked.blockSyncSnapshot ?? "")).not.toBeNull();

    const topicEntriesBlocked = await getTopicEntries(integrationDatabase, {
      topicId: created.topic.id,
      viewer: blockingActor,
      page: 1,
      pageSize: 20,
      skip: 0,
      sort: "oldest",
    });
    expect(parsePgSnapshot(topicEntriesBlocked.blockSyncSnapshot ?? "")).not.toBeNull();

    await expect(
      getEntryByPublicId(integrationDatabase, created.entry.publicId, blockingActor),
    ).resolves.toMatchObject({ blockedByViewer: true });
    await expect(
      getEntry(integrationDatabase, created.entry.id, otherActor),
    ).resolves.toMatchObject({
      blockedByViewer: false,
    });
    await expect(
      getEntry(integrationDatabase, created.entry.id, authorActor),
    ).resolves.toMatchObject({
      blockedByViewer: false,
    });
    await expect(getEntry(integrationDatabase, created.entry.id, null)).resolves.toMatchObject({
      blockedByViewer: false,
    });

    const entryBlockedRes = await getEntryRoute(
      new NextRequest(`${origin}/api/v1/entries/${created.entry.id}`, {
        headers: { cookie: sessionCookie(blockerSession.token, blockerSession.csrfToken) },
      }),
      { params: Promise.resolve({ entryId: created.entry.id }) },
    );
    expect(entryBlockedRes.headers.get("cache-control")).toBe("private, no-store");
    const entryBlockedPayload = await entryBlockedRes.json();
    expect(entryBlockedPayload.data.blockedByViewer).toBe(true);
    expect(JSON.stringify(entryBlockedPayload)).not.toMatch(/blockSyncSnapshot|syncSnapshot/u);

    const topicEntriesApiRes = await listTopicEntriesRoute(
      new NextRequest(`${origin}/api/v1/topics/${created.topic.id}/entries`, {
        headers: { cookie: sessionCookie(blockerSession.token, blockerSession.csrfToken) },
      }),
      { params: Promise.resolve({ topicId: created.topic.id }) },
    );
    expect(topicEntriesApiRes.status).toBe(200);
    const topicEntriesPayload = await topicEntriesApiRes.json();
    expect(topicEntriesPayload.data[0].blockedByViewer).toBe(true);
    expect(JSON.stringify(topicEntriesPayload)).not.toMatch(/blockSyncSnapshot|syncSnapshot/u);

    const entryOtherRes = await getEntryRoute(
      new NextRequest(`${origin}/api/v1/entries/${created.entry.id}`, {
        headers: { cookie: sessionCookie(otherSession.token, otherSession.csrfToken) },
      }),
      { params: Promise.resolve({ entryId: created.entry.id }) },
    );
    expect(entryOtherRes.headers.get("cache-control")).toBe("private, no-store");
    expect((await entryOtherRes.json()).data.blockedByViewer).toBe(false);

    const entryAnonRes = await getEntryRoute(
      new NextRequest(`${origin}/api/v1/entries/${created.entry.id}`),
      { params: Promise.resolve({ entryId: created.entry.id }) },
    );
    expect(entryAnonRes.headers.get("cache-control")).toBe("private, no-store");
    expect((await entryAnonRes.json()).data.blockedByViewer).toBe(false);

    const expiringSession = await createPersistedSession(blockingViewer.id);
    const missingProfileRes = await getUserRoute(
      new NextRequest(`${origin}/api/v1/users/olmayan_yazar_404`, {
        headers: { cookie: sessionCookie(expiringSession.token, expiringSession.csrfToken) },
      }),
      { params: Promise.resolve({ username: "olmayan_yazar_404" }) },
    );
    expect(missingProfileRes.status).toBe(404);
    expect(missingProfileRes.headers.get("cache-control")).toBe("private, no-store");
    expect(missingProfileRes.headers.get("set-cookie")).toBeNull();
    const persistedExpiring = await integrationDatabase.session.findUniqueOrThrow({
      where: { id: expiringSession.id },
      select: { expiresAt: true },
    });
    expect(persistedExpiring.expiresAt.getTime()).toBe(expiringSession.expiresAt.getTime());

    const profileBlockedRes = await getUserRoute(
      new NextRequest(`${origin}/api/v1/users/${author.username}`, {
        headers: { cookie: sessionCookie(blockerSession.token, blockerSession.csrfToken) },
      }),
      { params: Promise.resolve({ username: author.username }) },
    );
    expect(profileBlockedRes.headers.get("cache-control")).toBe("private, no-store");
    const profileBlockedPayload = await profileBlockedRes.json();
    expect(profileBlockedPayload.data.entries[0].blockedByViewer).toBe(true);
    expect(JSON.stringify(profileBlockedPayload)).not.toMatch(/blockSyncSnapshot|syncSnapshot/u);

    const profileOtherRes = await getUserRoute(
      new NextRequest(`${origin}/api/v1/users/${author.username}`, {
        headers: { cookie: sessionCookie(otherSession.token, otherSession.csrfToken) },
      }),
      { params: Promise.resolve({ username: author.username }) },
    );
    expect(profileOtherRes.headers.get("cache-control")).toBe("private, no-store");
    expect((await profileOtherRes.json()).data.entries[0].blockedByViewer).toBe(false);

    const profileSelfRes = await getUserRoute(
      new NextRequest(`${origin}/api/v1/users/${author.username}`, {
        headers: { cookie: sessionCookie(authorSession.token, authorSession.csrfToken) },
      }),
      { params: Promise.resolve({ username: author.username }) },
    );
    expect(profileSelfRes.headers.get("cache-control")).toBe("private, no-store");
    expect((await profileSelfRes.json()).data.entries[0].blockedByViewer).toBe(false);

    const profileAnonRes = await getUserRoute(
      new NextRequest(`${origin}/api/v1/users/${author.username}`),
      { params: Promise.resolve({ username: author.username }) },
    );
    expect(profileAnonRes.headers.get("cache-control")).toBe("private, no-store");
    expect((await profileAnonRes.json()).data.entries[0].blockedByViewer).toBe(false);

    const [blockerBookmarks, , bookmarksSnapshot] = await getBookmarks(
      integrationDatabase,
      blockingViewer.id,
      0,
      20,
    );
    expect(blockerBookmarks[0]?.entry.blockedByViewer).toBe(true);
    expect(parsePgSnapshot(bookmarksSnapshot ?? "")).not.toBeNull();
    const [otherBookmarks] = await getBookmarks(integrationDatabase, otherViewer.id, 0, 20);
    expect(otherBookmarks[0]?.entry.blockedByViewer).toBe(false);

    const [blockerVotes, , votesSnapshot] = await getVotes(
      integrationDatabase,
      blockingViewer.id,
      0,
      20,
    );
    expect(blockerVotes[0]?.entry.blockedByViewer).toBe(true);
    expect(parsePgSnapshot(votesSnapshot ?? "")).not.toBeNull();
    const [otherVotes] = await getVotes(integrationDatabase, otherViewer.id, 0, 20);
    expect(otherVotes[0]?.entry.blockedByViewer).toBe(false);

    const bookmarksApiRes = await getBookmarksRoute(
      new NextRequest(`${origin}/api/v1/me/bookmarks`, {
        headers: { cookie: sessionCookie(blockerSession.token, blockerSession.csrfToken) },
      }),
    );
    expect(bookmarksApiRes.headers.get("cache-control")).toBe("private, no-store");
    const bookmarksPayload = await bookmarksApiRes.json();
    expect(bookmarksPayload.data[0].entry.blockedByViewer).toBe(true);
    expect(JSON.stringify(bookmarksPayload)).not.toMatch(/blockSyncSnapshot|syncSnapshot/u);

    const votesApiRes = await getVotesRoute(
      new NextRequest(`${origin}/api/v1/me/votes`, {
        headers: { cookie: sessionCookie(blockerSession.token, blockerSession.csrfToken) },
      }),
    );
    expect(votesApiRes.headers.get("cache-control")).toBe("private, no-store");
    const votesPayload = await votesApiRes.json();
    expect(votesPayload.data[0].entry.blockedByViewer).toBe(true);
    expect(JSON.stringify(votesPayload)).not.toMatch(/blockSyncSnapshot|syncSnapshot/u);

    const unblockResult = await deleteBlock(
      integrationDatabase,
      actor(blockingViewer.id),
      author.id,
    );
    const unblockXid = parsePgXid(unblockResult.syncVersion);
    expect(unblockXid).not.toBeNull();
    expect(unblockXid! > blockXid!).toBe(true);
    expect(isXidVisibleInSnapshot(unblockXid!, postBlockSnap!)).toBe(false);

    const postUnblockState = await getBlockStateSnapshot(
      integrationDatabase,
      blockingViewer.id,
      author.id,
    );
    const postUnblockSnap = parsePgSnapshot(postUnblockState.syncSnapshot);
    expect(postUnblockState.blocked).toBe(false);
    expect(postUnblockSnap).not.toBeNull();
    expect(isXidVisibleInSnapshot(unblockXid!, postUnblockSnap!)).toBe(true);
    expect(isSnapshotStrictlyNewer(postUnblockSnap!, postBlockSnap!)).toBe(true);

    const postUnblockRouteRes = await getUserBlockStateRoute(
      new NextRequest(`${origin}/api/v1/me/blocks/${author.id}`, {
        headers: { cookie: sessionCookie(blockerSession.token, blockerSession.csrfToken) },
      }),
      { params: Promise.resolve({ userId: author.id }) },
    );
    expect(postUnblockRouteRes.status).toBe(200);
    expect(postUnblockRouteRes.headers.get("cache-control")).toBe("private, no-store");
    const postUnblockRoutePayload = await postUnblockRouteRes.json();
    expect(postUnblockRoutePayload.data.blocked).toBe(false);
    const postUnblockRouteSnap = parsePgSnapshot(postUnblockRoutePayload.data.syncSnapshot);
    expect(postUnblockRouteSnap).not.toBeNull();
    expect(isXidVisibleInSnapshot(unblockXid!, postUnblockRouteSnap!)).toBe(true);

    await expect(
      getEntry(integrationDatabase, created.entry.id, blockingActor),
    ).resolves.toMatchObject({
      blockedByViewer: false,
    });
    const profileUnblockedRes = await getUserRoute(
      new NextRequest(`${origin}/api/v1/users/${author.username}`, {
        headers: { cookie: sessionCookie(blockerSession.token, blockerSession.csrfToken) },
      }),
      { params: Promise.resolve({ username: author.username }) },
    );
    expect(profileUnblockedRes.headers.get("cache-control")).toBe("private, no-store");
    expect((await profileUnblockedRes.json()).data.entries[0].blockedByViewer).toBe(false);
    const [unblockedBookmarks] = await getBookmarks(integrationDatabase, blockingViewer.id, 0, 20);
    expect(unblockedBookmarks[0]?.entry.blockedByViewer).toBe(false);
    const [unblockedVotes] = await getVotes(integrationDatabase, blockingViewer.id, 0, 20);
    expect(unblockedVotes[0]?.entry.blockedByViewer).toBe(false);
  });

  it("does not leave a block relation when the target deactivates concurrently", async () => {
    const blocker = await createUser("deactivation_block_race_actor");
    const target = await createUser("deactivation_block_race_target");
    const targetPassword = "DeactivationBlockRacePassword123!";
    await integrationDatabase.user.update({
      where: { id: target.id },
      data: { passwordHash: await hashPassword(targetPassword) },
    });
    const heldRow = await holdUserRowLock(target.id);
    const deactivationOutcome = deactivateAccount(
      integrationDatabase,
      target.id,
      { currentPassword: targetPassword, usernameConfirmation: target.username },
      randomUUID(),
    ).then(
      () => ({ status: "fulfilled" as const }),
      (reason: unknown) => ({ status: "rejected" as const, reason }),
    );

    try {
      await waitForBlockedUserUpdate();
      const blockOutcome = putBlock(integrationDatabase, actor(blocker.id), target.id).then(
        (value) => ({ status: "fulfilled" as const, value }),
        (reason: unknown) => ({ status: "rejected" as const, reason }),
      );
      await waitForBlockedUserMutationLock();
      await heldRow.release();

      expect(await deactivationOutcome).toEqual({ status: "fulfilled" });
      expect(await blockOutcome).toMatchObject({
        status: "rejected",
        reason: { code: "USER_NOT_FOUND", status: 404 },
      });
    } finally {
      await heldRow.release();
    }

    expect(await integrationDatabase.userBlock.count({ where: { blockedId: target.id } })).toBe(0);
    expect(
      await integrationDatabase.auditLog.count({
        where: { actorId: blocker.id, action: "user.blocked", entityId: target.id },
      }),
    ).toBe(0);
  });

  it("blocks suspended content writes while keeping profile settings available", async () => {
    const writer = await createUser("suspended_writer");
    const author = await createUser("suspended_target_author");
    const blockTarget = await createUser("suspended_block_target");
    const topic = await createTopic(author.id, "Askıya alınmış kullanıcı sınırı");
    const targetEntry = topic.entry;
    const ownEntry = await createEntry(integrationDatabase, actor(writer.id), topic.topic.id, {
      body: "Askıya alma öncesinde oluşturulan ve sonradan değiştirilmeye çalışılan entry metni.",
    });

    await setVote(integrationDatabase, actor(writer.id), targetEntry.id, 1);
    await putBookmark(integrationDatabase, actor(writer.id), targetEntry.id);
    await putFollow(integrationDatabase, actor(writer.id), topic.topic.id);
    await putBlock(integrationDatabase, actor(writer.id), blockTarget.id);
    await integrationDatabase.user.update({
      where: { id: writer.id },
      data: { status: "SUSPENDED" },
    });

    const writes = [
      () =>
        createTopicWithFirstEntry(integrationDatabase, actor(writer.id), {
          title: "Askıdayken oluşturulamayan başlık",
          entryBody: "Bu ilk entry transaction tamamlanmadan reddedilmelidir.",
        }),
      () =>
        createEntry(integrationDatabase, actor(writer.id), topic.topic.id, {
          body: "Askıdayken mevcut başlığa eklenemeyen yeterince uzun entry metni.",
        }),
      () =>
        editEntry(
          integrationDatabase,
          actor(writer.id),
          { body: "Askıdayken değiştirilemeyen yeterince uzun entry metni." },
          ownEntry.id,
        ),
      () => deleteEntry(integrationDatabase, actor(writer.id), ownEntry.id),
      () => setVote(integrationDatabase, actor(writer.id), targetEntry.id, -1),
      () => removeVote(integrationDatabase, actor(writer.id), targetEntry.id),
      () => putBookmark(integrationDatabase, actor(writer.id), targetEntry.id),
      () => deleteBookmark(integrationDatabase, actor(writer.id), targetEntry.id),
      () => putFollow(integrationDatabase, actor(writer.id), topic.topic.id),
      () => deleteFollow(integrationDatabase, actor(writer.id), topic.topic.id),
      () => putBlock(integrationDatabase, actor(writer.id), blockTarget.id),
      () => deleteBlock(integrationDatabase, actor(writer.id), blockTarget.id),
      () =>
        createReport(integrationDatabase, actor(writer.id), {
          targetType: "ENTRY" as const,
          targetId: targetEntry.id,
          reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION" as const,
          details: "Askıdaki kullanıcı bu bildirimi oluşturamamalıdır.",
          evidence: {},
        }),
    ];

    for (const write of writes) {
      await expect(write()).rejects.toMatchObject({ code: "ACCOUNT_SUSPENDED", status: 403 });
    }
    await expect(
      updateProfile(
        integrationDatabase,
        writer.id,
        { displayName: "Askıdayken Ayarlanabilir", bio: null },
        randomUUID(),
      ),
    ).resolves.toMatchObject({
      status: "SUSPENDED",
      displayName: "Askıdayken Ayarlanabilir",
    });

    expect(
      await integrationDatabase.entry.findUniqueOrThrow({ where: { id: ownEntry.id } }),
    ).toMatchObject({
      body: ownEntry.body,
      status: "ACTIVE",
    });
    expect(await integrationDatabase.entryVote.count({ where: { userId: writer.id } })).toBe(1);
    expect(await integrationDatabase.entryBookmark.count({ where: { userId: writer.id } })).toBe(1);
    expect(await integrationDatabase.topicFollow.count({ where: { userId: writer.id } })).toBe(1);
    expect(await integrationDatabase.userBlock.count({ where: { blockerId: writer.id } })).toBe(1);
    expect(await integrationDatabase.report.count({ where: { reporterId: writer.id } })).toBe(0);
  });
});

describe("search, feeds and profiles with PostgreSQL", () => {
  it("resolves only visible canonical entry, topic, alias and writer references", async () => {
    const writer = await createUser("referansyazari");
    const mentioned = await createUser("gorunuryazar");
    const suspended = await createUser("askidayazar");
    const deactivated = await createUser("kapaliyazar");
    await integrationDatabase.user.update({
      where: { id: suspended.id },
      data: { status: "SUSPENDED" },
    });
    await integrationDatabase.user.update({
      where: { id: deactivated.id },
      data: { status: "DEACTIVATED" },
    });
    const visible = await createTopic(writer.id, "Görünür Kanonik Başlık");
    await integrationDatabase.topicAlias.create({
      data: {
        topicId: visible.topic.id,
        title: "Görünür Eski Ad",
        normalizedTitle: normalizeTopicTitle("Görünür Eski Ad"),
        slug: "gorunur-eski-ad",
      },
    });
    const hidden = await createTopic(writer.id, "Gizli Referans Başlığı");
    await integrationDatabase.topic.update({
      where: { id: hidden.topic.id },
      data: { status: "HIDDEN" },
    });
    await integrationDatabase.entry.update({
      where: { id: hidden.entry.id },
      data: { status: "HIDDEN", hiddenAt: new Date() },
    });

    const references = await getEntryReferenceIndex(integrationDatabase, [
      [
        "[[Görünür Kanonik Başlık]]",
        "(bkz: Görünür Eski Ad)",
        "(bkz: Gizli Referans Başlığı)",
        `(bkz: #${visible.entry.publicId})`,
        `(bkz: #${hidden.entry.publicId})`,
        `@${mentioned.username}`,
        `@${suspended.username}`,
        `@${deactivated.username}`,
      ].join(" "),
    ]);

    expect(references.topics?.get(normalizeTopicTitle("Görünür Kanonik Başlık"))).toBe(
      visible.topic.url,
    );
    expect(references.topics?.get(normalizeTopicTitle("Görünür Eski Ad"))).toBe(visible.topic.url);
    expect(references.topics?.has(normalizeTopicTitle("Gizli Referans Başlığı"))).toBe(false);
    expect(references.entries?.get(visible.entry.publicId)).toBe(
      `/entry/${visible.entry.publicId}`,
    );
    expect(references.entries?.has(hidden.entry.publicId)).toBe(false);
    expect(references.users).toEqual(new Set([mentioned.username, suspended.username]));
    // Renderer → kodlanmış segment → rota ayrıştırıcısı → gerçek DB görünürlüğü.
    // Boş indeks, hedef sonradan açıldığında/alias olduğunda eski href'i de sınar.
    for (const [title, expected] of [
      ["Gizli Referans Başlığı", { kind: "not-found" }],
      ["Görünür Eski Ad", { kind: "existing", url: visible.topic.url }],
      ["Henüz Açılmamış Başlık", { kind: "unopened", title: "Henüz Açılmamış Başlık" }],
    ] as const) {
      for (const body of [`(bkz: ${title})`, `[[${title}]]`]) {
        const token = tokenizeEntryBody(body)[0]!;
        expect(token.type).toBe("topic");
        if (token.type !== "topic") throw new Error("Expected topic reference");
        const parsedTitle = parseUnopenedTopicSegment(token.href.slice("/baslik/".length));
        expect(parsedTitle).toBe(title);
        await expect(
          resolveUnopenedTopicRoute(integrationDatabase, parsedTitle!, null),
        ).resolves.toEqual(expected);
      }
    }
  });

  /*
    BAŞLIK DİZİNİ GÖRÜNÜRLÜK SÖZLEŞMESİ — gerçek PostgreSQL ile.

    İlk yazımda dizin yalnız `status: ACTIVE, deletedAt: null` bakıyordu ve seed
    moderasyonunu atlıyordu: seed görünürlük katmanı entry'nin `status` alanına
    dokunmuyor, ayrı bir satırda `suppressed: true` yazıyor. Astra (18 Eylül)
    ölçtü — public özetin 1 saydığı başlığı dizin 2 gösteriyordu ve yalnız
    bastırılmış entry'si olan başlık dizine giriyordu.

    Bu testin işi o iki iddiayı gerçek veriyle çivilemek. Mock'la yazılamaz;
    kusur tam olarak sorgu koşullarındaydı.
  */
  it("keeps seed-suppressed entries out of the topic directory and its counts", async () => {
    /*
      Dizin artık sitemap'in gecikme penceresine uyuyor (varsayılan 360 dakika),
      yani taze açılan başlık hemen görünmez. Bu test görünürlük filtresini
      ölçtüğü için pencereyi sıfırlıyor; gecikmenin kendisi ayrı testte.
    */
    const settingsBefore = await integrationDatabase.agentGlobalSettings.findUniqueOrThrow({
      where: { id: "global" },
      select: { sitemapDelayMinutes: true },
    });
    await integrationDatabase.agentGlobalSettings.update({
      where: { id: "global" },
      data: { sitemapDelayMinutes: 0 },
    });

    const author = await createUser("directory_visibility_author");
    const moderator = await createUser("directory_visibility_moderator");
    // Trigger bastıranın aktif İNSAN ADMIN olmasını şart koşuyor.
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "ADMIN", kind: "HUMAN", status: "ACTIVE" },
    });

    const onlySuppressed = await createTopic(author.id, "Yalnız Bastırılmış Başlık");
    const mixed = await createTopic(author.id, "Karışık Görünürlüklü Başlık");
    const secondVisible = await createEntry(integrationDatabase, actor(author.id), mixed.topic.id, {
      body: "Bu entry görünür kalacak ve dizinde sayılmalı; ikinci bir gövde.",
    });

    /*
      Bastırma yalnız KANONİK SEED entry'sine uygulanabilir; veritabanı trigger'ı
      (`20260729170000_add_seed_entry_visibility`) diğerlerini reddediyor. Bu
      yüzden hedef entry'ler önce `origin = SEED` yapılıyor — gerçek seed
      korpusunun durumu bu.
    */
    const suppress = async (entryId: string) => {
      await integrationDatabase.entry.update({
        where: { id: entryId },
        data: { origin: "SEED" },
      });
      await integrationDatabase.seedEntryVisibility.create({
        data: {
          entryId,
          suppressed: true,
          suppressionReason: "dizin görünürlük sözleşmesi testi",
          suppressedById: moderator.id,
        },
      });
    };

    // Tek entry'si bastırılan başlık dizinden TAMAMEN düşmeli.
    await suppress(onlySuppressed.entry.id);
    // Karışık başlıkta ilk entry bastırılıyor; başlık kalmalı ama sayacı 1 olmalı.
    await suppress(mixed.entry.id);

    const page = await getTopicDirectoryPage(integrationDatabase, { page: 1 });
    const byId = new Map(page.topics.map((topic) => [topic.id, topic]));

    expect(byId.has(onlySuppressed.topic.id), "yalnız bastırılmış entry'si olan başlık").toBe(
      false,
    );

    const mixedRow = byId.get(mixed.topic.id);
    expect(mixedRow, "görünür entry'si kalan başlık dizinde durmalı").toBeDefined();
    expect(mixedRow?.entryCount, "sayaç görünürlükle süzülmeli").toBe(1);
    expect(secondVisible.id).toBeTruthy();

    // Ham `topic.entryCount` süzülmemiş sayaçtır; dizin ona GÜVENMEMELİ.
    const raw = await integrationDatabase.topic.findUniqueOrThrow({
      where: { id: mixed.topic.id },
      select: { entryCount: true },
    });
    expect(raw.entryCount).toBe(2);

    await integrationDatabase.agentGlobalSettings.update({
      where: { id: "global" },
      data: settingsBefore,
    });
  });

  // Talep stratejisi 4d: llms.txt en dolu başlıkları dizinle aynı politikayla, entry sayısına göre.
  it("lists the densest indexable topics by visible entry count under the directory policy", async () => {
    const settingsBefore = await integrationDatabase.agentGlobalSettings.findUniqueOrThrow({
      where: { id: "global" },
      select: { sitemapDelayMinutes: true },
    });
    await integrationDatabase.agentGlobalSettings.update({
      where: { id: "global" },
      data: { sitemapDelayMinutes: 0 },
    });
    const author = await createUser("densest_topics_author");
    const one = await createTopic(author.id, "Yoğunluk Bir Entry");
    const three = await createTopic(author.id, "Yoğunluk Üç Entry");
    const two = await createTopic(author.id, "Yoğunluk İki Entry");
    const hidden = await createTopic(author.id, "Yoğunluk Gizli Başlık");
    const add = (topicId: string, index: number) =>
      createEntry(integrationDatabase, actor(author.id), topicId, {
        body: `Yoğunluk sıralaması için ayrı bir gövde, numara ${index}; tekrar sayılmasın diye farklı.`,
      });
    await add(three.topic.id, 1);
    await add(three.topic.id, 2);
    await add(two.topic.id, 3);
    for (let index = 4; index < 8; index += 1) await add(hidden.topic.id, index);
    await integrationDatabase.topic.update({
      where: { id: hidden.topic.id },
      data: { status: "HIDDEN" },
    });

    const listed = await getDensestIndexableTopics(integrationDatabase, 200);
    const ids = listed.map((topic) => topic.id);
    expect(ids).not.toContain(hidden.topic.id);
    const order = [three.topic.id, two.topic.id, one.topic.id].map((id) => ids.indexOf(id));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((left, right) => left - right));
    expect(listed.find((topic) => topic.id === three.topic.id)?.entryCount).toBe(3);

    await integrationDatabase.agentGlobalSettings.update({
      where: { id: "global" },
      data: settingsBefore,
    });
  });

  /*
    SERP SNIPPET KAYNAĞI — gerçek PostgreSQL ile.

    Başlık sayfalarının meta description'ı 5.835 başlıkta AYNI şablon cümleydi.
    Artık en yüksek puanlı GÖRÜNÜR entry'den türüyor. Üç iddia: puan sırası,
    bastırılmış entry'nin dışarıda kalması, ve eşitlikte kararlı seçim (snippet
    istek başına değişirse Google'ın yeniden tarama kararı bozulur).
  */
  it("derives the topic snippet from the highest scored visible entry", async () => {
    const author = await createUser("snippet_author");
    const admin = await createUser("snippet_admin");
    await integrationDatabase.user.update({
      where: { id: admin.id },
      data: { role: "ADMIN", kind: "HUMAN", status: "ACTIVE" },
    });

    const created = await createTopic(author.id, "Snippet Kaynağı Başlığı");
    const middle = await createEntry(integrationDatabase, actor(author.id), created.topic.id, {
      body: "Orta puanlı entry; snippet yarışında ikinci sırada kalmalı.",
    });
    const best = await createEntry(integrationDatabase, actor(author.id), created.topic.id, {
      body: "En yüksek puanlı entry; description tam olarak bunu göstermeli.",
    });

    // `entries_score_consistency_check`: score = upvote - downvote. Sayaçlar da yazılır.
    await integrationDatabase.entry.update({
      where: { id: middle.id },
      data: { score: 5, upvoteCount: 5, downvoteCount: 0 },
    });
    await integrationDatabase.entry.update({
      where: { id: best.id },
      data: { score: 9, upvoteCount: 9, downvoteCount: 0 },
    });

    const top = await getTopicSnippetSource(integrationDatabase, created.topic.id);
    expect(top?.body).toContain("description tam olarak bunu göstermeli");

    // Bastırılmış entry en yüksek puanlı olsa bile snippet olamaz.
    await integrationDatabase.entry.update({ where: { id: best.id }, data: { origin: "SEED" } });
    await integrationDatabase.seedEntryVisibility.create({
      data: {
        entryId: best.id,
        suppressed: true,
        suppressionReason: "snippet görünürlük testi",
        suppressedById: admin.id,
      },
    });

    const afterSuppression = await getTopicSnippetSource(integrationDatabase, created.topic.id);
    expect(afterSuppression?.body).toContain("ikinci sırada kalmalı");

    /*
      EŞİTLİKTE KARARLILIK — Sol (18 Eylül) haklı olarak "test eşitlik durumu
      hiç kurmuyor, tie-break kaldırılsa yine geçer" dedi. Burada iki entry'ye
      AYNI puan ve AYNI `createdAt` veriliyor; seçim `id` ile kırılmalı ve
      tekrar tekrar aynı gelmeli.
    */
    const tieA = await createEntry(integrationDatabase, actor(author.id), created.topic.id, {
      body: "Eşitlik vakası A; aynı puan ve aynı zaman damgası taşıyacak.",
    });
    const tieB = await createEntry(integrationDatabase, actor(author.id), created.topic.id, {
      body: "Eşitlik vakası B; aynı puan ve aynı zaman damgası taşıyacak.",
    });
    const sameMoment = new Date("2026-09-18T00:00:00.000Z");
    for (const id of [tieA.id, tieB.id])
      await integrationDatabase.entry.update({
        where: { id },
        data: { score: 40, upvoteCount: 40, downvoteCount: 0, createdAt: sameMoment },
      });

    const first = await getTopicSnippetSource(integrationDatabase, created.topic.id);
    const second = await getTopicSnippetSource(integrationDatabase, created.topic.id);
    expect(first?.body).toBe(second?.body);
    const expectedWinner = [tieA, tieB].sort((left, right) => (left.id < right.id ? -1 : 1))[0]!;
    expect(first?.body).toBe(expectedWinner.body);

    // Silinmiş entry en yüksek puanlı olsa bile snippet olamaz.
    await integrationDatabase.entry.update({
      where: { id: expectedWinner.id },
      data: { status: "DELETED", deletedAt: new Date() },
    });
    const afterDelete = await getTopicSnippetSource(integrationDatabase, created.topic.id);
    expect(afterDelete?.body).not.toBe(expectedWinner.body);
  });

  /*
    DİZİN, SİTEMAP İLE AYNI POLİTİKAYA UYAR — gerçek PostgreSQL ile.

    Sol (18 Eylül) blocker olarak işaretledi: dizin yalnız `status` + görünür
    entry'ye bakıyordu ve indeksleme kontrol düzlemini atlıyordu. Sonuç,
    `sitemapDelayMinutes` gecikmesinin fiilen kalkması ve `NOINDEX_AGENT_CONTENT`
    altında ajan başlıklarının crawler'a iç linkle sunulmasıydı. Sitemap'in
    bilerek dışarıda tuttuğu başlığa kanonik iç link vermek aynı politikanın
    ihlalidir.
  */
  it("applies the sitemap indexing policy to the topic directory", async () => {
    const author = await createUser("directory_policy_author");
    const fresh = await createTopic(author.id, "Gecikme Penceresindeki Başlık");

    const settings = () =>
      integrationDatabase.agentGlobalSettings.findUniqueOrThrow({
        where: { id: "global" },
        select: { indexingMode: true, sitemapDelayMinutes: true, agentTopicIndexingEnabled: true },
      });
    const before = await settings();
    const restore = () =>
      integrationDatabase.agentGlobalSettings.update({ where: { id: "global" }, data: before });

    try {
      // 1) Gecikme penceresi: yeni açılan başlık dizine HENÜZ girmemeli.
      await integrationDatabase.agentGlobalSettings.update({
        where: { id: "global" },
        data: { indexingMode: "INDEX_ALL", sitemapDelayMinutes: 360 },
      });
      const delayed = await getTopicDirectoryPage(integrationDatabase, { page: 1 });
      expect(delayed.topics.some((topic) => topic.id === fresh.topic.id)).toBe(false);

      // Gecikme sıfırlanınca aynı başlık görünür.
      await integrationDatabase.agentGlobalSettings.update({
        where: { id: "global" },
        data: { sitemapDelayMinutes: 0 },
      });
      const immediate = await getTopicDirectoryPage(integrationDatabase, { page: 1 });
      expect(immediate.topics.some((topic) => topic.id === fresh.topic.id)).toBe(true);

      /*
        2) `NOINDEX_AGENT_CONTENT`: sitemap ajan başlıklarını dışarıda tutar,
        dizin de tutmalı. Sol (18 Eylül) bu dalın hiç sınanmadığını söyledi.
      */
      const agentTopic = await integrationDatabase.topic.findUniqueOrThrow({
        where: { id: fresh.topic.id },
        select: { createdById: true },
      });
      // `users_agent_login_disabled_check`: AGENT kullanıcısının girişi kapalı olmalı.
      await integrationDatabase.user.update({
        where: { id: agentTopic.createdById },
        data: { kind: "AGENT", loginDisabled: true },
      });
      await integrationDatabase.agentGlobalSettings.update({
        where: { id: "global" },
        data: { indexingMode: "NOINDEX_AGENT_CONTENT" },
      });
      const agentMode = await getTopicDirectoryPage(integrationDatabase, { page: 1 });
      expect(
        agentMode.topics.some((topic) => topic.id === fresh.topic.id),
        "ajan başlığı NOINDEX_AGENT_CONTENT altında dizine girmemeli",
      ).toBe(false);

      // 3) `agentTopicIndexingEnabled=false` de aynı sonucu vermeli.
      await integrationDatabase.agentGlobalSettings.update({
        where: { id: "global" },
        data: { indexingMode: "INDEX_ALL", agentTopicIndexingEnabled: false },
      });
      const agentDisabled = await getTopicDirectoryPage(integrationDatabase, { page: 1 });
      expect(
        agentDisabled.topics.some((topic) => topic.id === fresh.topic.id),
        "agentTopicIndexingEnabled=false altında da girmemeli",
      ).toBe(false);

      // 4) Dinamik indeksleme kapalıyken dizin boşalır ve kendisi de noindex olur.
      await integrationDatabase.agentGlobalSettings.update({
        where: { id: "global" },
        data: { indexingMode: "NOINDEX_ALL_DYNAMIC", agentTopicIndexingEnabled: true },
      });
      const off = await getTopicDirectoryPage(integrationDatabase, { page: 1 });
      expect(off.topics).toEqual([]);
      expect(off.totalItems).toBe(0);
      expect(off.dynamicIndexingDisabled).toBe(true);

      /*
        Alan doğru olsa da SAYFA noindex üretmezse iş yarım kalır. Sol: "test
        `dynamicIndexingDisabled` alanını kontrol ediyor fakat gerçek metadata'nın
        noindex ürettiğini kontrol etmiyor; robots satırları silinse test geçer."
      */
      const { generateMetadata } = await import("@/app/basliklar/[page]/page");
      const metadata = await generateMetadata({ params: Promise.resolve({ page: "2" }) });
      expect(metadata.robots).toEqual({ index: false, follow: true });
    } finally {
      await restore();
    }
  });

  /*
    ENTRY'NİN KANONİK EVİ — gerçek PostgreSQL ile.

    `/entry/N` sayfaları başlık sayfasının kopyasıydı: canlı örneklemde
    başlıkların %50'sinde tek entry var, ikisi de `index, follow`, ikisi de
    kendine canonical. Sitemap'in %76'sı (18.515 URL) bu kopyalara gidiyordu.

    Entry artık DOĞRU başlık sayfasına canonical veriyor. "Doğru" önemli: 20'den
    sonraki entry'nin metni 1. sayfada yok, canonical'ı oraya göstermek yanlış
    olurdu. Hesap varsayılan görünümün sırasıyla (`createdAt asc`) aynı olmalı.
  */
  it("maps an entry to the topic page that actually contains it", async () => {
    const author = await createUser("entry_page_author");
    const created = await createTopic(author.id, "Sayfa Eşleme Başlığı");

    // İlk entry birinci sayfada.
    expect(
      await getEntryTopicPage(integrationDatabase, {
        id: created.entry.id,
        topicId: created.topic.id,
        createdAt: created.entry.createdAt,
      }),
    ).toBe(1);

    // 20'lik sayfada 21. entry ikinci sayfaya düşmeli.
    const extra = [];
    for (let index = 0; index < 22; index += 1)
      extra.push(
        await createEntry(integrationDatabase, actor(author.id), created.topic.id, {
          body: `Sayfa eşleme gövdesi ${index}; yeterince uzun bir metin olmalı.`,
        }),
      );

    // Başlığın ilk entry'si `created.entry`; `extra[0]` ikinci entry demek.
    // Yani 20. entry `extra[18]`, 21. entry `extra[19]`.
    const twentieth = extra[18]!;
    const twentyFirst = extra[19]!;
    expect(
      await getEntryTopicPage(integrationDatabase, {
        id: twentieth.id,
        topicId: created.topic.id,
        createdAt: twentieth.createdAt,
      }),
      "20. entry hâlâ birinci sayfada",
    ).toBe(1);
    expect(
      await getEntryTopicPage(integrationDatabase, {
        id: twentyFirst.id,
        topicId: created.topic.id,
        createdAt: twentyFirst.createdAt,
      }),
      "21. entry ikinci sayfada",
    ).toBe(2);
  });

  /*
    SLUG ÇAKIŞMASI — gerçek PostgreSQL ile.

    Benzersizlik `normalizedTitle` üzerinde, ADRES ise `slug` üzerinden kuruluyor
    ve slug üretimi kayıplı. "j cut" ile "j-cut" farklı `normalizedTitle` taşır,
    benzersizlik kontrolünü geçer, ama ikisi de `j-cut` slug'ını üretir ve okur
    için ayırt edilemez. Canlıda 24 böyle grup ölçüldü; `j-cut--973` (14 entry)
    ve `j-cut--1573` (2 entry) aynı tanımı veriyor.

    Bu, tek kelime farkıyla ayrışan 588 başlıkla aynı sorun DEĞİL — orada
    slug'lar da farklı ve ayrıştırmak kök bulma ister.
  */
  it("treats a slug collision as a canonical candidate instead of a new topic", async () => {
    const author = await createUser("slug_collision_author");
    const existing = await createTopic(author.id, "j-cut");

    // Farklı normalizedTitle, AYNI slug.
    const proposal = await resolveCanonicalTopicProposal(integrationDatabase, "j cut");
    expect(proposal?.topic.id, "mevcut başlık kanonik aday olmalı").toBe(existing.topic.id);
    expect(proposal?.reason).toBe("SLUG_COLLISION");

    // Oluşturma yolu da aynı kararı vermeli, yoksa öneriden geçip kopya açılır.
    await expect(
      createTopicWithFirstEntry(integrationDatabase, actor(author.id), {
        title: "j cut",
        entryBody: "Slug çakışması testinde açılmaması gereken ikinci başlığın gövdesi.",
      }),
    ).rejects.toMatchObject({ status: 409 });

    // ADD_ENTRY stratejisinde kopya açmak yerine mevcut başlığa yazar.
    const added = await createTopicWithFirstEntry(
      integrationDatabase,
      actor(author.id),
      {
        title: "j cut",
        entryBody: "Slug çakışmasında mevcut başlığa eklenen gövde; yeni başlık açılmamalı.",
      },
      { canonicalConflictStrategy: "ADD_ENTRY" },
    );
    expect(added.resolution).toBe("EXISTING");
    expect(added.topic.id).toBe(existing.topic.id);

    const sameSlug = await integrationDatabase.topic.count({
      where: { slug: "j-cut", status: "ACTIVE" },
    });
    expect(sameSlug, "aynı slug'lı ikinci başlık açılmamalı").toBe(1);
  });

  it("searches topics, aliases, users and active entries with stable result contracts", async () => {
    const writer = await createUser("acikkaynakci");
    await integrationDatabase.user.update({
      where: { id: writer.id },
      data: { displayName: "İstanbul Açık Kaynak Topluluğu" },
    });
    const created = await createTopic(writer.id, "Açık Kaynak Kültürü");
    await integrationDatabase.topicAlias.create({
      data: {
        topicId: created.topic.id,
        title: "Özgür Yazılım",
        normalizedTitle: normalizeTopicTitle("Özgür Yazılım"),
        slug: "ozgur-yazilim",
      },
    });
    await integrationDatabase.entry.update({
      where: { id: created.entry.id },
      data: {
        body: "Güvenli veri arama için benzersiz bir PostgreSQL entry içeriği.",
        normalizedBody: "güvenli veri arama için benzersiz bir postgresql entry içeriği.",
      },
    });

    const topicResults = await searchAll(integrationDatabase, {
      query: "AÇIK KAYNAK",
      type: "topics",
      page: 1,
      pageSize: 20,
      skip: 0,
    });
    expect(topicResults.results[0]).toMatchObject({ type: "topic", id: created.topic.id });
    expect(
      (
        await searchAll(integrationDatabase, {
          query: "özgür yazılım",
          type: "topics",
          page: 1,
          pageSize: 20,
          skip: 0,
        })
      ).results[0],
    ).toMatchObject({ type: "topic", id: created.topic.id });
    const displayNamePrefix = await searchAll(integrationDatabase, {
      query: "istanbul açık",
      type: "users",
      page: 1,
      pageSize: 20,
      skip: 0,
    });
    expect(displayNamePrefix.results[0]).toMatchObject({ type: "user", id: writer.id });
    expect(displayNamePrefix.results[0]?.rank).toBeGreaterThanOrEqual(2_000);
    const displayNameExact = await searchAll(integrationDatabase, {
      query: "İstanbul Açık Kaynak Topluluğu",
      type: "users",
      page: 1,
      pageSize: 20,
      skip: 0,
    });
    expect(displayNameExact.results[0]).toMatchObject({ type: "user", id: writer.id });
    expect(displayNameExact.results[0]?.rank).toBeGreaterThanOrEqual(3_000);
    const entryResults = await searchAll(integrationDatabase, {
      query: "benzersiz postgresql",
      type: "entries",
      page: 1,
      pageSize: 20,
      skip: 0,
    });
    expect(entryResults.results[0]).toMatchObject({ type: "entry", id: created.entry.id });
    expect(entryResults.results[0]?.snippet.length).toBeLessThanOrEqual(180);

    const slash = String.fromCharCode(92);
    const literalQuery = `literal%_${slash}arama`;
    const literalTopic = await createTopic(
      writer.id,
      `Yalnızca ${literalQuery} işaretlerini içeren başlık`,
    );
    const literalResults = await searchAll(integrationDatabase, {
      query: literalQuery,
      type: "topics",
      page: 1,
      pageSize: 20,
      skip: 0,
    });
    expect(literalResults.results).toHaveLength(1);
    expect(literalResults.results[0]).toMatchObject({ type: "topic", id: literalTopic.topic.id });
    const emptyLiteralPage = await searchAll(integrationDatabase, {
      query: literalQuery,
      type: "topics",
      page: 2,
      pageSize: 20,
      skip: 20,
    });
    expect(emptyLiteralPage).toMatchObject({ results: [], totalItems: 1 });

    const topicPlanRows = await integrationDatabase.$transaction(async (transaction) => {
      await transaction.$executeRaw`SET LOCAL enable_seqscan = off`;
      return transaction.$queryRaw<Array<{ "QUERY PLAN": string }>>(Prisma.sql`
        EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
        ${buildSearchQuery({ query: "özgür yazılım", type: "topics", skip: 0, take: 20 })}
      `);
    });
    const topicPlan = topicPlanRows.map((row) => row["QUERY PLAN"]).join("\n");
    expect(topicPlan).toContain("topic_aliases_normalized_title_trgm_idx");
    expect(topicPlan).not.toMatch(/entries|users/u);

    await integrationDatabase.entry.update({
      where: { id: created.entry.id },
      data: { status: "HIDDEN", hiddenAt: new Date() },
    });
    expect(
      (
        await searchAll(integrationDatabase, {
          query: "benzersiz postgresql",
          type: "entries",
          page: 1,
          pageSize: 20,
          skip: 0,
        })
      ).results,
    ).toHaveLength(0);
  });

  it("calculates rolling and Istanbul-day feeds, DEBE and randomKey selection", async () => {
    const now = new Date("2026-07-16T12:00:00.000Z");
    const author = await createUser("feed_author");
    const secondAuthor = await createUser("feed_second");
    const voter = await createUser("feed_voter");
    const first = await createTopic(author.id, "Akış Formülü Başlığı");
    const secondEntry = await createEntry(
      integrationDatabase,
      actor(secondAuthor.id),
      first.topic.id,
      {
        body: "Akış formülünde ikinci yazarı temsil eden yeterince uzun entry.",
      },
    );
    const previousDayEntryAt = new Date("2026-07-15T20:00:00.000Z");
    const todayEntryAt = new Date("2026-07-16T10:00:00.000Z");
    await integrationDatabase.entry.update({
      where: { id: first.entry.id },
      data: {
        createdAt: previousDayEntryAt,
        score: 1,
        upvoteCount: 1,
      },
    });
    await integrationDatabase.entry.update({
      where: { id: secondEntry.id },
      data: {
        createdAt: todayEntryAt,
        score: 1,
        upvoteCount: 1,
      },
    });
    await integrationDatabase.topic.update({
      where: { id: first.topic.id },
      data: { lastEntryAt: todayEntryAt },
    });
    await integrationDatabase.entryVote.createMany({
      data: [
        {
          entryId: first.entry.id,
          userId: voter.id,
          value: 1,
          createdAt: previousDayEntryAt,
          updatedAt: previousDayEntryAt,
        },
        {
          entryId: secondEntry.id,
          userId: voter.id,
          value: 1,
          createdAt: todayEntryAt,
          updatedAt: todayEntryAt,
        },
      ],
    });

    const trending = await getTopicFeed(integrationDatabase, {
      feed: "trending",
      page: 1,
      pageSize: 30,
      skip: 0,
      now,
    });
    const trendTopic = trending.topics.find((topic) => topic.id === first.topic.id);
    expect(trendTopic).toMatchObject({
      activeEntryCount: 2,
      uniqueAuthorCount: 2,
      positiveVotes: 2,
      negativeVotes: 0,
    });
    expect(trendTopic?.trendScore).toBe(
      calculateTrendScore({
        activeEntryCount: 2,
        uniqueAuthorCount: 2,
        positiveVotes: 2,
        negativeVotes: 0,
        hoursSinceLastActiveEntry: 2,
      }),
    );
    const popular = await getTopicFeed(integrationDatabase, {
      feed: "popular",
      page: 1,
      pageSize: 30,
      skip: 0,
      now,
    });
    expect(popular.topics.find((topic) => topic.id === first.topic.id)).toMatchObject({
      activeEntryCount: 1,
      positiveVotes: 1,
    });
    expect((await getDebe(integrationDatabase, now)).map((entry) => entry.id)).toEqual([
      first.entry.id,
    ]);

    const second = await createTopic(author.id, "Rastgele İkinci Başlık");
    await integrationDatabase.topic.update({
      where: { id: first.topic.id },
      data: { randomKey: 0.2 },
    });
    await integrationDatabase.topic.update({
      where: { id: second.topic.id },
      data: { randomKey: 0.8 },
    });
    await expect(getRandomTopic(integrationDatabase, 0.5)).resolves.toMatchObject({
      id: second.topic.id,
    });
    await integrationDatabase.topic.update({
      where: { id: second.topic.id },
      data: { status: "HIDDEN" },
    });
    await expect(getRandomTopic(integrationDatabase, 0.5)).resolves.toMatchObject({
      id: first.topic.id,
    });

    await integrationDatabase.topic.update({
      where: { id: first.topic.id },
      data: { createdAt: new Date("2026-07-14T10:00:00.000Z"), lastEntryAt: todayEntryAt },
    });
    await integrationDatabase.topic.update({
      where: { id: second.topic.id },
      data: { status: "ACTIVE", createdAt: now, lastEntryAt: previousDayEntryAt },
    });
    await integrationDatabase.entry.update({
      where: { id: second.entry.id },
      data: { createdAt: new Date("2026-07-14T10:00:00.000Z") },
    });
    const recent = await getTopicFeed(integrationDatabase, {
      feed: "recent",
      page: 1,
      pageSize: 30,
      skip: 0,
      now,
    });
    expect(recent.topics.slice(0, 2).map((topic) => topic.id)).toEqual([
      first.topic.id,
      second.topic.id,
    ]);
    const newest = await getTopicFeed(integrationDatabase, {
      feed: "new",
      page: 1,
      pageSize: 30,
      skip: 0,
      now,
    });
    expect(newest.topics[0]?.id).toBe(second.topic.id);

    const recent24Hours = await getTopicFeed(integrationDatabase, {
      feed: "recent",
      window: "24h",
      page: 1,
      pageSize: 30,
      skip: 0,
      now,
    });
    expect(recent24Hours.topics.map((topic) => topic.id)).toEqual([first.topic.id]);
    expect(recent24Hours.topics[0]).toMatchObject({ activeEntryCount: 2 });

    const trending24Hours = await getTopicFeed(integrationDatabase, {
      feed: "trending",
      window: "24h",
      page: 1,
      pageSize: 30,
      skip: 0,
      now,
    });
    expect(trending24Hours.topics.map((topic) => topic.id)).toEqual([first.topic.id]);

    const new24Hours = await getTopicFeed(integrationDatabase, {
      feed: "new",
      window: "24h",
      page: 1,
      pageSize: 30,
      skip: 0,
      now,
    });
    expect(new24Hours.topics.map((topic) => topic.id)).toEqual([second.topic.id]);
    expect(new24Hours.topics[0]).toMatchObject({ activeEntryCount: 0 });

    const scopedEntries = await getTopicEntries(integrationDatabase, {
      topicId: first.topic.id,
      viewer: null,
      page: 1,
      pageSize: 20,
      skip: 0,
      sort: "oldest",
      createdAtWindow: {
        start: new Date("2026-07-16T00:00:00.000Z"),
        end: now,
      },
    });
    expect(scopedEntries.entries.map((entry) => entry.id)).toEqual([secondEntry.id]);
    expect(scopedEntries.totalItems).toBe(1);

    for (const feed of ["trending", "new"] as const) {
      const emptyPage = await getTopicFeed(integrationDatabase, {
        feed,
        page: 3,
        pageSize: 20,
        skip: 40,
        now,
      });
      expect(emptyPage).toMatchObject({ topics: [], totalItems: 2 });
    }

    await integrationDatabase.topic.createMany({
      data: Array.from({ length: 31 }, (_, index) => ({
        title: `Akış sınırı ${index}`,
        normalizedTitle: `akış sınırı ${index}`,
        slug: `akis-siniri-${index}`,
        createdById: author.id,
      })),
    });
    /*
      18 Eylül 2026: akışın TOPLAM sınırı kaldırıldı. Bu iddia eskiden 31 başlıktan
      yalnız 30'unun dönmesini, yani sol şeridin 30. başlıkta bitmesini çiviliyordu.
      Gökhan'ın sorusu üzerine kaldırıldı: ekşi ve normalsözlükte sol frame
      sınırsız sayfalanıyor, bizimki 30'da duruyordu. Sınır ürün kararı değil,
      `bf70853` güvenlik/performans commit'inden gelen bir sorgu kelepçesiydi.

      Emniyet kalktı değil, yer değiştirdi: istek başına sayfa boyutu ve derinlik
      hâlâ bağlı — aşağıdaki iki iddia onu sınıyor.

      Ajan tarafı ETKİLENMEZ: algı `listScoredTopics`/`listChronologicalTopics`'i
      kendi sınırlarıyla (`runtimeTrendingTopicLimit = 8`, `runtimeNewTopicLimit = 4`)
      doğrudan çağırır, `boundedFeedWindow`'a hiç uğramaz.
    */
    const uncapped = await getTopicFeed(integrationDatabase, {
      feed: "new",
      page: 1,
      pageSize: 50,
      skip: 0,
      now,
    });
    expect(uncapped.topics.length).toBeGreaterThan(30);
    expect(uncapped.totalItems).toBe(uncapped.topics.length);

    // Sayfa boyutu istek başına bağlı: 50'den fazlası istenirse 50 döner.
    const wide = await getTopicFeed(integrationDatabase, {
      feed: "new",
      page: 1,
      pageSize: 500,
      skip: 0,
      now,
    });
    expect(wide.topics.length).toBeLessThanOrEqual(50);

    // 30'dan derin sayfa artık BOŞ DEĞİL; eski kelepçede `take: 0` dönüyordu.
    const deep = await getTopicFeed(integrationDatabase, {
      feed: "new",
      page: 2,
      pageSize: 20,
      skip: 30,
      now,
    });
    expect(deep.topics.length).toBeGreaterThan(0);

    // `totalItems` artık GERÇEK sayı; eskiden `Math.min(toplam, 30)` ile kırpılıyordu
    // ve sayfalama bileşeni bu yüzden 2 sayfadan fazlasını hiç göstermiyordu.
    expect(uncapped.totalItems).toBeGreaterThan(30);
  });

  it("returns paginated public profiles without private email fields", async () => {
    const writer = await createUser("profile_writer");
    const created = await createTopic(writer.id, "Profil Başlığı");
    await createEntry(integrationDatabase, actor(writer.id), created.topic.id, {
      body: "Profil sayfalamasında ikinci sırada duran yeterince uzun entry.",
    });
    await integrationDatabase.user.update({
      where: { id: writer.id },
      data: { status: "SUSPENDED", bio: "Güvenli ve herkese açık profil açıklaması." },
    });

    const result = await getPublicProfile(integrationDatabase, {
      username: "PROFILE_WRITER",
      skip: 0,
      take: 1,
    });
    expect(result.profile).toMatchObject({
      id: writer.id,
      status: "SUSPENDED",
      activeEntryCount: 2,
      openedActiveTopicCount: 1,
    });
    expect(Object.keys(result.profile)).not.toContain("email");
    expect(result.entries).toHaveLength(1);
    expect(result.totalItems).toBe(2);

    await integrationDatabase.user.update({
      where: { id: writer.id },
      data: {
        username: `deleted_${writer.id.replaceAll("-", "").slice(0, 12)}`,
        usernameNormalized: `deleted_${writer.id.replaceAll("-", "").slice(0, 12)}`,
        displayName: "silinmiş hesap",
        bio: null,
        status: "DEACTIVATED",
        deactivatedAt: new Date(),
      },
    });
    const anonymous = await getPublicProfile(integrationDatabase, {
      username: `deleted_${writer.id.replaceAll("-", "").slice(0, 12)}`,
      skip: 0,
      take: 20,
    });
    expect(anonymous.profile).toMatchObject({
      displayName: "silinmiş hesap",
      bio: null,
      status: "DEACTIVATED",
    });
    expect(anonymous.entries).toHaveLength(2);
  });
});

describe("reports and moderation with PostgreSQL", () => {
  it("kullanıcı listesindeki ret sayısı yalnız görülebilen Gammaz gerekçelerini içerir", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const db = integrationDatabase;
    const sender = await createUser("retgonderen");
    const owner = await createUser("retkonusu");
    const reviewer = await createUser("retinceleme");
    const admin = await createUser("retyonetim");
    await db.user.update({ where: { id: reviewer.id }, data: { role: "MODERATOR" } });
    await db.user.update({ where: { id: admin.id }, data: { role: "ADMIN" } });
    await grantGammazCapability(sender.id, admin.id);
    await grantReviewCapability(admin.id, "FORMAT_MODERATOR");
    await grantReviewCapability(admin.id, "LEGAL_REVIEWER");
    await grantReviewCapability(reviewer.id, "FORMAT_MODERATOR", admin.id);
    const cases = [
      {
        reason: "TOPIC_CANONICALIZATION_REQUEST" as const,
        evidence: { suggestedTitle: "Önerilen başlık" },
      },
      {
        reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK" as const,
        evidence: { legalRiskCategory: "COMMERCIAL_RISK" as const },
      },
      {
        reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK" as const,
        evidence: { legalRiskCategory: "PERSONAL_RIGHTS" as const },
      },
    ];
    for (const [index, item] of cases.entries()) {
      const { topic } = await createTopic(owner.id, "İncelenen farklı başlık " + index);
      const report = await createReport(db, actor(sender.id), {
        targetType: "TOPIC",
        targetId: topic.id,
        details: "Deneme için konuyu inceleyin.",
        ...item,
      });
      await decideReport(db, actor(admin.id), report.id, "REJECTED", {
        resolutionNote: "Sınamada sunulan gerekçe yeterli bulunmadı.",
      });
    }
    const legacy = await createTopic(owner.id, "Anayasa öncesi bildirim");
    await db.report.create({
      data: {
        reporterId: sender.id,
        targetType: "TOPIC",
        targetId: legacy.topic.id,
        reason: "SPAM",
        status: "REJECTED",
        handledById: admin.id,
        handledAt: new Date(),
        resolutionNote: "Önceki sistemde reddedilen kayıt.",
      },
    });
    async function client(userId: string) {
      const session = await createPersistedSession(userId);
      return async (query: string) => {
        const request = new NextRequest(applicationOrigin() + "/api/v1/moderation/users" + query, {
          headers: { cookie: sessionCookie(session.token, session.csrfToken) },
        });
        const response = await moderatorUsers(request);
        expect(response.status).toBe(200);
        const { data, meta } = (await response.json()) as {
          data: { id: string; _count: { reportsCreated: number } }[];
          meta: { totalItems: number };
        };
        expect(meta.totalItems).toBe(query ? 1 : 4);
        return data.find((row) => row.id === sender.id)?._count.reportsCreated;
      };
    }
    const format = await client(reviewer.id);
    const both = await client(admin.id);
    const filter = "?q=retgonderen";
    expect(await both(filter)).toBe(3);
    expect.soft(await format("")).toBe(1);
    expect.soft(await format(filter)).toBe(1);
    await db.userModerationCapability.updateMany({
      where: {
        userId: { in: [admin.id, reviewer.id] },
        capability: "FORMAT_MODERATOR",
        revokedAt: null,
      },
      data: {
        revokedById: admin.id,
        revokedAt: new Date(),
        revocationReason: "Format kuyruğu yetkisi geri alındı.",
      },
    });
    expect.soft(await format(filter)).toBe(0);
    expect.soft(await both(filter)).toBe(2);
    expect(await db.report.count({ where: { reporterId: sender.id, status: "REJECTED" } })).toBe(4);
  });

  it("denetim listesinde bildirim kanıtı ve kararı yalnız etkin inceleme yetkisiyle okunur", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const db = integrationDatabase;
    const formatReviewer = await createUser("audit_format");
    const legalReviewer = await createUser("audit_legal");
    const reporter = await createUser("audit_sender_f");
    const other = await createUser("audit_sender_l");
    const owner = await createUser("audit_owner");
    await db.user.update({ where: { id: formatReviewer.id }, data: { role: "MODERATOR" } });
    await db.user.update({ where: { id: legalReviewer.id }, data: { role: "ADMIN" } });
    await grantReviewCapability(formatReviewer.id, "FORMAT_MODERATOR", legalReviewer.id);
    await grantReviewCapability(legalReviewer.id, "LEGAL_REVIEWER");
    await grantGammazCapability(reporter.id, legalReviewer.id);
    await grantGammazCapability(other.id, legalReviewer.id);
    const topic = await createTopic(owner.id, "İki farklı inceleme gerekçesi");
    const format = await createReport(db, actor(reporter.id), {
      targetType: "TOPIC",
      targetId: topic.topic.id,
      reason: "TOPIC_CANONICALIZATION_REQUEST",
      details: "Bu başlığın bir önceki adını inceleyin.",
      evidence: { suggestedTitle: "Deneme için önerilen ad" },
    });
    const legalActor = actor(other.id);
    const legal = await createReport(db, legalActor, {
      targetType: "TOPIC",
      targetId: topic.topic.id,
      reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK",
      details: "Deneme için hukuk incelemesi gerekiyor.",
      evidence: { legalRiskCategory: "COMMERCIAL_RISK" },
    });
    await decideReport(db, actor(legalReviewer.id), legal.id, "ACCEPTED", {
      resolutionNote: "Hukuk incelemesinde gerekçe kabul edildi.",
    });
    await decideReport(db, actor(formatReviewer.id), format.id, "REJECTED", {
      resolutionNote: "Önerilen başlık için gerekçe yetersiz.",
    });
    const hide = actor(legalReviewer.id);
    await setTopicVisibility(db, hide, topic.topic.id, true, {
      sourceReportId: legal.id,
      reason: "Hukuk incelemesine bağlı gizleme gerekçesi.",
    });
    const independent = await createTopic(owner.id, "Bağımsız bir konu");
    await setTopicVisibility(db, actor(formatReviewer.id), independent.topic.id, true, {
      reason: "Bildirime bağlı olmayan gizleme.",
    });
    const read = async (id: string, scope = "entityType=Report") => {
      const session = await createPersistedSession(id);
      return async (query = "") => {
        const request = new NextRequest(
          applicationOrigin() + "/api/v1/moderation/audit?" + scope + query,
          { headers: { cookie: sessionCookie(session.token, session.csrfToken) } },
        );
        const response = await moderationAuditResponse(request);
        expect(response.status).toBe(200);
        return (await response.json()) as {
          data: Array<{
            actorId: string;
            entityId: string;
            metadata: { reason?: string; reviewTrack?: string; evidence?: object };
          }>;
          meta: { totalItems: number };
        };
      };
    };
    const f = await read(formatReviewer.id),
      l = await read(legalReviewer.id);
    const fActions = await read(formatReviewer.id, "action=topic.hidden");
    const lActions = await read(legalReviewer.id, "action=topic.hidden");
    const checkActions = async (view: typeof f, linked: boolean) => {
      const { data, meta } = await view();
      expect.soft(meta.totalItems).toBe(linked ? 2 : 1);
      expect
        .soft(data.map((row) => row.entityId).sort())
        .toEqual((linked ? [topic.topic.id, independent.topic.id] : [independent.topic.id]).sort());
      const one = await view("&requestId=" + hide.requestId);
      expect.soft([one.data.length, one.meta.totalItems]).toEqual(linked ? [1, 1] : [0, 0]);
    };
    await checkActions(fActions, false);
    await checkActions(lActions, true);
    for (const [view, own, forbidden, track] of [
      [f, format, legal, "FORMAT"],
      [l, legal, format, "LEGAL"],
    ] as const) {
      const response = await view();
      expect.soft(response.meta.totalItems).toBe(2);
      expect.soft(response.data.filter((row) => row.entityId !== own.id).length).toBe(0);
      expect
        .soft(
          response.data.filter(
            (row) => row.entityId === forbidden.id && row.metadata.evidence !== undefined,
          ).length,
        )
        .toBe(0);
      expect
        .soft(
          response.data.filter(
            (row) => row.entityId === forbidden.id && row.metadata.reviewTrack !== undefined,
          ).length,
        )
        .toBe(0);
      expect
        .soft(response.data.filter((row) => row.metadata.reason === forbidden.reason).length)
        .toBe(0);
      expect
        .soft(response.data.find((row) => row.metadata.reason === own.reason)?.metadata.evidence)
        .toEqual(own.evidence);
      expect
        .soft(
          response.data.find((row) => row.entityId === own.id && row.metadata.reviewTrack)?.metadata
            .reviewTrack,
        )
        .toBe(track);
      const empty = await view("&pageSize=1&page=3");
      expect.soft([empty.data.length, empty.meta.totalItems]).toEqual([0, 2]);
    }
    for (const filter of ["&actorId=" + other.id, "&requestId=" + legalActor.requestId]) {
      const hidden = await f(filter);
      expect.soft([hidden.data.length, hidden.meta.totalItems]).toEqual([0, 0]);
    }
    expect.soft((await f("&action=moderation.completed")).meta.totalItems).toBe(1);
    await grantReviewCapability(formatReviewer.id, "LEGAL_REVIEWER", legalReviewer.id);
    expect((await f()).meta.totalItems).toBe(4);
    await checkActions(fActions, true);
    await db.userModerationCapability.updateMany({
      where: { userId: formatReviewer.id, revokedAt: null },
      data: {
        revokedById: legalReviewer.id,
        revokedAt: new Date(),
        revocationReason: "Deneme inceleme yetkileri kaldırıldı.",
      },
    });
    const none = await f();
    expect.soft([none.data.length, none.meta.totalItems]).toEqual([0, 0]);
    await checkActions(fActions, false);
    expect(await db.auditLog.count({ where: { entityType: "Report" } })).toBe(4);
    // Aynı kullanıcı, aynı hedef ve gerekçe. İkinci gizleme bağımsız ama
    // geçmiş satırlardan hangisinin hukuk kararına bağlı olduğu ayırt edilemez.
    await grantReviewCapability(legalReviewer.id, "FORMAT_MODERATOR");
    const same = actor(legalReviewer.id);
    await setTopicVisibility(db, same, topic.topic.id, false, {
      reason: "Bağımsız gizleme öncesi başlığı geri aç.",
    });
    await setTopicVisibility(db, same, topic.topic.id, true, {
      reason: "Hukuk incelemesine bağlı gizleme gerekçesi.",
    });
    await db.auditLog.create({
      data: {
        actorId: legalReviewer.id,
        action: "topic.hidden",
        entityType: "Topic",
        entityId: topic.topic.id,
        requestId: randomUUID(),
        metadata: { reason: "Eşleşmeyen işlem" },
      },
    });
    expect(await db.auditLog.count({ where: { action: "topic.hidden" } })).toBe(4);
    expect((await lActions()).meta.totalItems).toBe(3);
    await checkActions(fActions, false);
    expect((await fActions("&requestId=" + same.requestId)).meta.totalItems).toBe(0);
    const time = new Date("2026-03-06T09:00:00.000Z");
    const historic = await db.report.create({
      data: {
        targetType: "TOPIC",
        targetId: topic.topic.id,
        reporterId: owner.id,
        reason: "SPAM",
        status: "REJECTED",
        handledById: legalReviewer.id,
        handledAt: time,
        resolutionNote: "Tarihsel kayıt denemesi tamamlandı.",
      },
    });
    const historicId = randomUUID();
    const earlier = {
      actorId: other.id,
      entityType: "Report",
      requestId: historicId,
      action: "moderation.completed",
      createdAt: time,
      metadata: { decision: "REJECTED", targetType: "TOPIC", targetId: topic.topic.id },
    };
    await db.auditLog.createMany({
      data: [
        { ...earlier, entityId: historic.id },
        { ...earlier, entityId: legal.id },
        { ...earlier, entityId: randomUUID() },
        { ...earlier, entityId: null },
      ],
    });
    const path =
      "&requestId=" +
      historicId +
      "&actorId=" +
      other.id +
      "&action=moderation.completed&from=" +
      time.toISOString() +
      "&to=" +
      time.toISOString();
    const old = await f(path);
    expect.soft(old.data.map((row) => row.entityId)).toEqual([historic.id]);
    expect.soft(old.meta.totalItems).toBe(1);
    expect.soft((await l(path)).meta.totalItems).toBe(2);
    const after = await l(
      "&requestId=" + historicId + "&from=" + new Date(time.getTime() + 1).toISOString(),
    );
    expect.soft([after.data.length, after.meta.totalItems]).toEqual([0, 0]);
    const before = await l(
      "&requestId=" + historicId + "&to=" + new Date(time.getTime() - 1).toISOString(),
    );
    expect.soft([before.data.length, before.meta.totalItems]).toEqual([0, 0]);
    expect(await db.auditLog.count({ where: { requestId: historicId } })).toBe(4);
    // Aynı istekte farklı nesnelerin bulunması toplamı veya denetim sırasını açmamalı.
    await db.auditLog.createMany({
      data: [
        {
          ...earlier,
          entityId: topic.topic.id,
          entityType: "Topic",
          action: "topic.created",
          metadata: {},
        },
        {
          ...earlier,
          entityId: null,
          entityType: "aGeNtFuture",
          action: "maintenance.completed",
          metadata: {},
        },
        {
          ...earlier,
          entityId: null,
          entityType: "Runtime",
          action: "aGeNt.settings.changed",
          metadata: {},
        },
        {
          ...earlier,
          entityId: legal.id,
          entityType: "RePoRT",
          action: "historic.decision",
          metadata: {},
        },
        {
          ...earlier,
          entityId: null,
          entityType: "Report",
          action: "moderation.completed",
          metadata: { result: "RESOLVED", evidence: { legalRiskCategory: "COMMERCIAL_RISK" } },
        },
      ],
    });
    const mixed = await getAuditLogs(db, actor(formatReviewer.id), {
      requestId: historicId,
      skip: 0,
      take: 20,
    });
    const expected = await db.auditLog.findMany({
      where: { requestId: historicId, entityId: { in: [historic.id, topic.topic.id] } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    expect(mixed[1]).toBe(2);
    expect(mixed[0].map((row) => row.id)).toEqual(expected.map((row) => row.id));
    const [later, total] = await getAuditLogs(db, actor(formatReviewer.id), {
      requestId: historicId,
      skip: 1,
      take: 1,
    });
    expect([later.length, total, later[0]?.id]).toEqual([1, 2, expected[1]?.id]);
    const [, adminTotal] = await getAuditLogs(db, actor(legalReviewer.id), {
      requestId: historicId,
      skip: 0,
      take: 20,
    });
    expect(adminTotal).toBe(6);
  });

  it("grants and revokes GAMMAZ independently of role and admin count with immutable evidence", async () => {
    const firstAdmin = await createUser("gammaz_admin_one");
    const secondAdmin = await createUser("gammaz_admin_two");
    await integrationDatabase.user.updateMany({
      where: { id: { in: [firstAdmin.id, secondAdmin.id] } },
      data: { role: "ADMIN" },
    });
    await expect(
      setUserModerationCapability(
        integrationDatabase,
        actor(firstAdmin.id),
        secondAdmin.id,
        "GAMMAZ",
        true,
        { reason: "İlk aşamada başka bir admin hesabına doğrudan grant yapılamaz." },
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    await expect(
      setUserModerationCapability(
        integrationDatabase,
        actor(firstAdmin.id),
        firstAdmin.id,
        "GAMMAZ",
        true,
        { reason: "İlk aşama anayasal gammaz yetkisi açıkça veriliyor." },
      ),
    ).resolves.toMatchObject({ userId: firstAdmin.id, capability: "GAMMAZ", active: true });
    await expect(
      userHasModerationCapability(integrationDatabase, firstAdmin.id, "GAMMAZ"),
    ).resolves.toBe(true);
    expect(
      await integrationDatabase.user.count({ where: { role: "ADMIN", status: "ACTIVE" } }),
    ).toBe(2);
    await expect(
      setUserModerationCapability(
        integrationDatabase,
        actor(firstAdmin.id),
        firstAdmin.id,
        "GAMMAZ",
        false,
        { reason: "Yetki geri alma ve audit akışı doğrulanıyor." },
      ),
    ).resolves.toMatchObject({ active: false });
    await expect(
      userHasModerationCapability(integrationDatabase, firstAdmin.id, "GAMMAZ"),
    ).resolves.toBe(false);
    expect(
      await integrationDatabase.moderationAction.count({
        where: { targetId: firstAdmin.id, actionType: { startsWith: "CAPABILITY_" } },
      }),
    ).toBe(2);
    expect(
      await integrationDatabase.auditLog.count({
        where: {
          entityType: "UserModerationCapability",
          action: { in: ["user.capability_granted", "user.capability_revoked"] },
        },
      }),
    ).toBe(2);
    expect(
      await integrationDatabase.outboxEvent.count({
        where: { eventType: { in: ["user.capability_granted", "user.capability_revoked"] } },
      }),
    ).toBe(2);
  });

  it("hides every agent control-plane audit record from moderators but keeps it for HUMAN ADMIN", async () => {
    const moderator = await createUser("agent_audit_moderator");
    const admin = await createUser("agent_audit_admin");
    await Promise.all([
      integrationDatabase.user.update({
        where: { id: moderator.id },
        data: { role: "MODERATOR" },
      }),
      integrationDatabase.user.update({
        where: { id: admin.id },
        data: { role: "ADMIN" },
      }),
    ]);
    await integrationDatabase.auditLog.createMany({
      data: [
        {
          actorId: admin.id,
          action: "moderation.completed",
          entityType: "Report",
          entityId: null,
          requestId: randomUUID(),
          metadata: { result: "RESOLVED" },
        },
        {
          actorId: admin.id,
          action: "agent.settings.changed",
          entityType: "AgentGlobalSettings",
          entityId: null,
          requestId: randomUUID(),
          metadata: { agentProfileId: randomUUID(), runtimeProvider: "protected" },
        },
        {
          actorId: admin.id,
          action: "maintenance.completed",
          entityType: "AgentFutureControlRecord",
          entityId: null,
          requestId: randomUUID(),
          metadata: { agentProfileId: randomUUID() },
        },
      ],
    });

    const [moderatorLogs, moderatorTotal] = await getAuditLogs(
      integrationDatabase,
      actor(moderator.id),
      { skip: 0, take: 20 },
    );
    expect(moderatorTotal).toBe(1);
    expect(moderatorLogs.map(({ action }) => action)).toEqual(["moderation.completed"]);

    const [explicitAgentLogs, explicitAgentTotal] = await getAuditLogs(
      integrationDatabase,
      actor(moderator.id),
      { action: "agent.settings.changed", skip: 0, take: 20 },
    );
    expect(explicitAgentLogs).toEqual([]);
    expect(explicitAgentTotal).toBe(0);

    const [adminLogs, adminTotal] = await getAuditLogs(integrationDatabase, actor(admin.id), {
      skip: 0,
      take: 20,
    });
    expect(adminTotal).toBe(3);
    expect(adminLogs.map(({ action }) => action)).toEqual(
      expect.arrayContaining([
        "moderation.completed",
        "agent.settings.changed",
        "maintenance.completed",
      ]),
    );
  });

  it("creates a constitutional gammaz atomically and rejects missing capability, own, duplicate and suspended reports", async () => {
    const reporter = await createUser("reporter_one");
    const author = await createUser("reported_author");
    const created = await createTopic(author.id, "Bildirilecek Başlık");
    const second = await createTopic(author.id, "Düzeltilecek Başlık");
    await expect(
      createReport(integrationDatabase, actor(reporter.id), {
        targetType: "ENTRY",
        targetId: created.entry.id,
        reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
        details: "Entry sözlük işlevlerinden hiçbirini yerine getirmiyor.",
        evidence: {},
      }),
    ).rejects.toMatchObject({ code: "GAMMAZ_CAPABILITY_REQUIRED", status: 403 });
    await grantGammazCapability(reporter.id);
    const report = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "ENTRY",
      targetId: created.entry.id,
      reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
      details: "Entry sözlük işlevlerinden hiçbirini yerine getirmiyor.",
      evidence: {},
    });
    expect(report).toMatchObject({
      reporterId: reporter.id,
      status: "OPEN",
      reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
      evidence: {},
    });
    await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "TOPIC",
      targetId: second.topic.id,
      reason: "TOPIC_CANONICALIZATION_REQUEST",
      details: "Başlığın kanonik sözlük adresi daha sade kurulmalıdır.",
      evidence: { suggestedTitle: "kanonik başlık" },
    });
    expect(
      await integrationDatabase.outboxEvent.count({ where: { eventType: "report.created" } }),
    ).toBe(2);
    expect(await integrationDatabase.auditLog.count({ where: { action: "report.created" } })).toBe(
      2,
    );
    await expect(
      createReport(integrationDatabase, actor(reporter.id), {
        targetType: "ENTRY",
        targetId: created.entry.id,
        reason: "GAMMAZ_4_PHYSICAL_ENTRY_REFERENCE",
        details: "Entry başlıktaki başka entry’lere fiziksel olarak referans veriyor.",
        evidence: {},
      }),
    ).rejects.toMatchObject({ code: "REPORT_ALREADY_OPEN", status: 409 });
    await grantGammazCapability(author.id);
    await expect(
      createReport(integrationDatabase, actor(author.id), {
        targetType: "TOPIC",
        targetId: created.topic.id,
        reason: "TOPIC_CANONICALIZATION_REQUEST",
        details: "Kendi başlığını bildirmeyi deniyor.",
        evidence: { suggestedTitle: "başka başlık" },
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    await integrationDatabase.entry.update({
      where: { id: second.entry.id },
      data: { status: "HIDDEN", hiddenAt: new Date() },
    });
    await expect(
      createReport(integrationDatabase, actor(reporter.id), {
        targetType: "ENTRY",
        targetId: second.entry.id,
        reason: "GAMMAZ_5_DICTIONARY_META",
        details: "Zaten gizlenmiş entry için yeni gammaz oluşturmayı deniyor.",
        evidence: {},
      }),
    ).rejects.toMatchObject({ code: "REPORT_NOT_FOUND", status: 404 });
    await integrationDatabase.user.update({
      where: { id: reporter.id },
      data: { status: "SUSPENDED" },
    });
    await expect(
      createReport(integrationDatabase, actor(reporter.id), {
        targetType: "ENTRY",
        targetId: second.entry.id,
        reason: "GAMMAZ_5_DICTIONARY_META",
        details: "Askıdaki hesap yeni gammaz oluşturmayı deniyor.",
        evidence: {},
      }),
    ).rejects.toMatchObject({ code: "ACCOUNT_SUSPENDED", status: 403 });
  });

  it("validates entry evidence identity, topic and lifecycle before persisting a gammaz", async () => {
    const reporter = await createUser("gammaz_evidence_reporter");
    const author = await createUser("gammaz_evidence_author");
    await grantGammazCapability(reporter.id);
    const target = await createTopic(author.id, "Gammaz Delil Başlığı");
    const duplicate = await createEntry(integrationDatabase, actor(author.id), target.topic.id, {
      body: "Bu entry kopya karşılaştırması için aynı başlıkta aktif kalır.",
    });
    const otherTopic = await createTopic(author.id, "Başka Delil Başlığı");

    await expect(
      createReport(integrationDatabase, actor(reporter.id), {
        targetType: "ENTRY",
        targetId: target.entry.id,
        reason: "GAMMAZ_8_DUPLICATE_ENTRY",
        details: "Önceki aktif entry ile aynı anlatımı tekrar ediyor.",
        evidence: { duplicateEntryPublicId: otherTopic.entry.publicId },
      }),
    ).rejects.toMatchObject({ code: "GAMMAZ_EVIDENCE_TARGET_MISMATCH", status: 422 });

    const created = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "ENTRY",
      targetId: target.entry.id,
      reason: "GAMMAZ_8_DUPLICATE_ENTRY",
      details: "Önceki aktif entry ile aynı anlatımı tekrar ediyor.",
      evidence: { duplicateEntryPublicId: duplicate.publicId },
    });
    expect(created.evidence).toMatchObject({
      duplicateEntryPublicId: duplicate.publicId,
      evidenceEntryId: duplicate.id,
      evidenceEntryStatus: "ACTIVE",
    });

    await integrationDatabase.report.update({
      where: { id: created.id },
      data: {
        status: "REJECTED",
        handledById: reporter.id,
        handledAt: new Date(),
        resolutionNote: "Yeni lifecycle denemesi için açık rapor kapatılıyor.",
      },
    });
    await integrationDatabase.entry.update({
      where: { id: duplicate.id },
      data: { status: "HIDDEN", hiddenAt: new Date() },
    });
    await expect(
      createReport(integrationDatabase, actor(reporter.id), {
        targetType: "ENTRY",
        targetId: target.entry.id,
        reason: "GAMMAZ_8_DUPLICATE_ENTRY",
        details: "Gizlenmiş entry aktif kopya delili olarak kullanılamaz.",
        evidence: { duplicateEntryPublicId: duplicate.publicId },
      }),
    ).rejects.toMatchObject({ code: "GAMMAZ_EVIDENCE_NOT_ACTIVE", status: 422 });
  });

  it("requires the exact review capability, rejects target-owner conflicts and keeps decisions immutable", async () => {
    const reporter = await createUser("constitutional_reporter");
    const moderator = await createUser("constitutional_moderator");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    const author = await createUser("constitutional_author");
    await grantGammazCapability(reporter.id);
    const externalTarget = await createTopic(author.id, "Anayasal Moderasyon Kararı");
    const externalReport = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "ENTRY",
      targetId: externalTarget.entry.id,
      reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
      details: "Entry bağımsız bir sözlük işlevi taşımadığı için inceleniyor.",
      evidence: {},
    });

    await expect(
      decideReport(integrationDatabase, actor(moderator.id), externalReport.id, "ACCEPTED", {
        resolutionNote: "Format gerekçesi doğru görünse de capability olmadan karar verilemez.",
      }),
    ).rejects.toMatchObject({ code: "MODERATION_CAPABILITY_REQUIRED", status: 403 });
    await expect(
      authorizeModerationCommand(integrationDatabase, actor(moderator.id), {
        reportDecisionId: externalReport.id,
      }),
    ).rejects.toMatchObject({ code: "MODERATION_CAPABILITY_REQUIRED", status: 403 });

    await grantReviewCapability(moderator.id, "FORMAT_MODERATOR");
    await expect(
      authorizeModerationCommand(integrationDatabase, actor(moderator.id), {
        reportDecisionId: externalReport.id,
      }),
    ).resolves.toBeUndefined();
    const decided = await decideReport(
      integrationDatabase,
      actor(moderator.id),
      externalReport.id,
      "ACCEPTED",
      {
        resolutionNote: "Anayasal format gerekçesi hedef ve kanıtla doğrulandı.",
      },
    );
    expect(decided).toMatchObject({
      status: "RESOLVED",
      decision: {
        moderatorId: moderator.id,
        reviewTrack: "FORMAT",
        outcome: "ACCEPTED",
        constitutionalArticles: [6, 17],
      },
    });
    await expect(
      authorizeModerationCommand(integrationDatabase, actor(moderator.id), {
        contentAction: {
          sourceReportId: externalReport.id,
          targetType: "ENTRY",
          targetId: externalTarget.entry.id,
          actionType: "ENTRY_HIDDEN",
        },
      }),
    ).resolves.toBeUndefined();
    await expect(
      authorizeModerationCommand(integrationDatabase, actor(moderator.id), {
        contentAction: {
          sourceReportId: externalReport.id,
          targetType: "ENTRY",
          targetId: externalTarget.entry.id,
          actionType: "TOPIC_HIDDEN",
        },
      }),
    ).rejects.toMatchObject({ code: "MODERATION_ACTION_NOT_ALLOWED", status: 422 });
    const otherTarget = await createTopic(author.id, "Başka Anayasal Moderasyon Hedefi");
    await expect(
      authorizeModerationCommand(integrationDatabase, actor(moderator.id), {
        contentAction: {
          sourceReportId: externalReport.id,
          targetType: "ENTRY",
          targetId: otherTarget.entry.id,
          actionType: "ENTRY_HIDDEN",
        },
      }),
    ).rejects.toMatchObject({ code: "MODERATION_DECISION_TARGET_MISMATCH", status: 422 });
    await expect(
      authorizeModerationCommand(integrationDatabase, actor(moderator.id), {
        contentAction: {
          targetType: "ENTRY",
          targetId: externalTarget.entry.id,
          actionType: "ENTRY_HIDDEN",
        },
      }),
    ).resolves.toBeUndefined();
    await expect(
      authorizeModerationCommand(integrationDatabase, actor(moderator.id), {
        contentAction: {
          targetType: "ENTRY",
          targetId: "00000000-0000-4000-8000-000000000999",
          actionType: "ENTRY_HIDDEN",
        },
      }),
    ).rejects.toMatchObject({ code: "REPORT_NOT_FOUND", status: 404 });
    await expect(
      integrationDatabase.moderationAction.create({
        data: {
          moderatorId: moderator.id,
          reportId: externalReport.id,
          decisionId: decided.decision.id,
          actionType: "TOPIC_HIDDEN",
          targetType: "ENTRY",
          targetId: externalTarget.entry.id,
          reason: "Database yanlış anayasal içerik işlemini reddetmelidir.",
          metadata: {},
        },
      }),
    ).rejects.toThrow(/not allowed/);
    await setEntryVisibility(
      integrationDatabase,
      actor(moderator.id),
      externalTarget.entry.id,
      true,
      {
        reason: "Kabul edilen format gerekçesi ayrı içerik işlemiyle uygulanıyor.",
        sourceReportId: externalReport.id,
      },
    );
    expect(
      await integrationDatabase.moderationAction.findFirst({
        where: { reportId: externalReport.id, targetType: "ENTRY" },
      }),
    ).toMatchObject({
      decisionId: decided.decision.id,
      actionType: "ENTRY_HIDDEN",
    });
    const moveTarget = await createTopic(author.id, "İkinci İçerik İşlemi Hedefi");
    await expect(
      moveEntry(integrationDatabase, actor(moderator.id), externalTarget.entry.id, {
        reason: "Aynı karar için ikinci içerik işlemi uygulanmamalıdır.",
        targetTopicId: moveTarget.topic.id,
        sourceReportId: externalReport.id,
      }),
    ).rejects.toMatchObject({ code: "MODERATION_ACTION_ALREADY_APPLIED", status: 409 });
    await expect(
      integrationDatabase.gammazDecision.update({
        where: { id: decided.decision.id },
        data: { rationale: "Immutable karar sonradan değiştirilemez." },
      }),
    ).rejects.toThrow(/append-only/);

    const ownedTarget = await createTopic(moderator.id, "Çıkar Çatışması Başlığı");
    await expect(
      authorizeModerationCommand(integrationDatabase, actor(moderator.id), {
        contentAction: {
          targetType: "TOPIC",
          targetId: ownedTarget.topic.id,
          actionType: "TOPIC_HIDDEN",
        },
      }),
    ).rejects.toMatchObject({ code: "MODERATION_CONFLICT_OF_INTEREST", status: 403 });
    await expect(
      setTopicVisibility(integrationDatabase, actor(moderator.id), ownedTarget.topic.id, true, {
        reason: "Capability sahibi de kendi başlığını doğrudan modere edemez.",
      }),
    ).rejects.toMatchObject({ code: "MODERATION_CONFLICT_OF_INTEREST", status: 403 });
    const ownedReport = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "TOPIC",
      targetId: ownedTarget.topic.id,
      reason: "TOPIC_CANONICALIZATION_REQUEST",
      details: "Başlık için daha açık bir kanonik adres öneriliyor.",
      evidence: { suggestedTitle: "çıkar çatışması" },
    });
    await expect(
      decideReport(integrationDatabase, actor(moderator.id), ownedReport.id, "REJECTED", {
        resolutionNote: "Hedef sahibi kendi içeriği hakkında karar veremez.",
      }),
    ).rejects.toMatchObject({ code: "MODERATION_CONFLICT_OF_INTEREST", status: 403 });
  });

  it("format ve hukuk kayıtları liste, süzgeç, toplam, ilişkili kayıt ve işlem geçmişinde aynı yetkiyi arar", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const formatReviewer = await createUser("review_format");
    const legalReviewer = await createUser("review_legal");
    const both = await createUser("review_both");
    const reporter = await createUser("reporter_track");
    const other = await createUser("reporter_legal");
    const owner = await createUser("owner_track");
    await integrationDatabase.user.updateMany({
      where: { id: { in: [formatReviewer.id, legalReviewer.id, both.id] } },
      data: { role: "ADMIN" },
    });
    for (const user of [formatReviewer, legalReviewer, both, reporter, other]) {
      if (user.id === reporter.id || user.id === other.id)
        await grantGammazCapability(user.id, both.id);
      else {
        if (user.id !== legalReviewer.id) await grantReviewCapability(user.id, "FORMAT_MODERATOR");
        if (user.id !== formatReviewer.id) await grantReviewCapability(user.id, "LEGAL_REVIEWER");
      }
    }
    const topic = await createTopic(owner.id, "İnceleme hattı örneği");
    const format = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "TOPIC",
      targetId: topic.topic.id,
      reason: "TOPIC_CANONICALIZATION_REQUEST",
      details: "Bu başlık için önerilen asıl ad farklı.",
      evidence: { suggestedTitle: "Ana başlık örneği" },
    });
    const legal = await createReport(integrationDatabase, actor(other.id), {
      targetType: "TOPIC",
      targetId: topic.topic.id,
      reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK",
      details: "Bu konunun ilgili değerlendirme kuyruğuna alınması gerekiyor.",
      evidence: { legalRiskCategory: "COMMERCIAL_RISK" },
    });
    async function client(userId: string) {
      const session = await createPersistedSession(userId);
      const get = (p: string) =>
        new NextRequest(applicationOrigin() + "/api/v1/moderation/reports" + p, {
          headers: { cookie: sessionCookie(session.token, session.csrfToken) },
        });
      return {
        counts: async (openReports: number, reports24h: number, actions24h = 0) => {
          const response = await getDashboardResponse(
            new NextRequest(applicationOrigin() + "/api/v1/moderation/dashboard", {
              headers: { cookie: sessionCookie(session.token, session.csrfToken) },
            }),
          );
          expect(response.status).toBe(200);
          expect
            .soft((await response.json()).data)
            .toMatchObject({ openReports, reports24h, actions24h });
        },
        list: async (q = "") => moderationReportsResponse(get(q)),
        detail: async (id: string) =>
          moderationReportResponse(get("/" + id), { params: Promise.resolve({ reportId: id }) }),
      };
    }
    const f = await client(formatReviewer.id),
      l = await client(legalReviewer.id),
      all = await client(both.id);
    async function checkRows(response: Response, ids: string[], total = ids.length) {
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        data: { id: string }[];
        meta: { totalItems: number };
      };
      expect.soft(body.data.map((row) => row.id).sort()).toEqual([...ids].sort());
      expect.soft(body.meta.totalItems).toBe(total);
    }
    for (const [view, own, otherTrack] of [
      [f, format, legal],
      [l, legal, format],
    ] as const) {
      await checkRows(await view.list(), [own.id]);
      await view.counts(1, 1);
      await checkRows(await view.list("?reason=" + own.reason), [own.id]);
      await checkRows(await view.list("?reason=" + otherTrack.reason), []);
      await checkRows(await view.list("?page=2&pageSize=1"), [], 1);
      expect((await view.detail(otherTrack.id)).status).toBe(403);
      const response = await view.detail(own.id);
      expect(response.status).toBe(200);
      const payload = (await response.json()) as { data: { relatedReports: { id: string }[] } };
      expect.soft(payload.data.relatedReports.map((r) => r.id)).toEqual([own.id]);
    }
    await checkRows(await all.list(), [format.id, legal.id]);
    await all.counts(2, 2);
    const bothData = (await (await all.detail(format.id)).json()) as {
      data: { relatedReports: { id: string }[] };
    };
    expect(bothData.data.relatedReports.map((row) => row.id).sort()).toEqual(
      [format.id, legal.id].sort(),
    );
    await expect(
      getModerationReports(integrationDatabase, actor(formatReviewer.id), {
        reviewTrack: "LEGAL",
        skip: 0,
        take: 20,
      }),
    ).rejects.toMatchObject({ status: 403 });
    const [without, count] = await getModerationReports(integrationDatabase, actor(both.id), {
      reviewTrack: "LEGAL",
      reason: "TOPIC_CANONICALIZATION_REQUEST",
      skip: 0,
      take: 20,
    });
    expect.soft([without.length, count]).toEqual([0, 0]);
    await decideReport(integrationDatabase, actor(legalReviewer.id), legal.id, "ACCEPTED", {
      resolutionNote: "Yetkili inceleme sonrasında gerekçe kabul edildi.",
    });
    await setTopicVisibility(integrationDatabase, actor(legalReviewer.id), topic.topic.id, true, {
      reason: "İnceleme kararı gereğince başlık gizlendi.",
      sourceReportId: legal.id,
    });
    const history = async (view: typeof f) => {
      const response = await view.detail(format.id);
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        data: { moderationActions: { reportId: string | null }[] };
      };
      return body.data.moderationActions.map((item) => item.reportId);
    };
    expect.soft(await history(f)).toEqual([]);
    expect(await history(all)).toEqual([legal.id]);
    await f.counts(1, 1);
    await all.counts(1, 2, 2);
    await checkRows(await f.list("?status=RESOLVED"), []);
    await checkRows(await l.list("?status=RESOLVED"), [legal.id]);
    await integrationDatabase.userModerationCapability.updateMany({
      where: { userId: both.id, capability: "LEGAL_REVIEWER" },
      data: {
        revokedById: both.id,
        revokedAt: new Date(),
        revocationReason: "Deneme yetkisinin süresi doldu.",
      },
    });
    await checkRows(await all.list(), [format.id]);
    await all.counts(1, 1);
    await l.counts(0, 1, 2);
    expect.soft(await history(all)).toEqual([]);
    expect((await all.detail(legal.id)).status).toBe(403);
    // Bildirimsiz işlem her iki hesap için geçmişte ve panoda sayılmaya devam eder.
    await setTopicVisibility(integrationDatabase, actor(formatReviewer.id), topic.topic.id, false, {
      reason: "Bağımsız bir işlemle başlık tekrar açıldı.",
    });
    expect(await history(all)).toEqual([null]);
    await all.counts(1, 1, 1);
    await l.counts(0, 1, 3);
    await integrationDatabase.userModerationCapability.updateMany({
      where: { userId: both.id, capability: "FORMAT_MODERATOR", revokedAt: null },
      data: {
        revokedById: both.id,
        revokedAt: new Date(),
        revocationReason: "İkinci deneme yetkisi de kaldırıldı.",
      },
    });
    expect((await all.list()).status).toBe(403);
    await all.counts(0, 0, 1);
  });

  it("görevi kaldırılan kişi eski oturum ve kalan yetkiyle rapor listesine erişemez", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const reviewer = await createUser("review_role_change");
    await integrationDatabase.user.update({ where: { id: reviewer.id }, data: { role: "ADMIN" } });
    await grantReviewCapability(reviewer.id, "FORMAT_MODERATOR");
    const saved = await createPersistedSession(reviewer.id);
    const list = () =>
      moderationReportsResponse(
        new NextRequest(applicationOrigin() + "/api/v1/moderation/reports", {
          headers: { cookie: sessionCookie(saved.token, saved.csrfToken) },
        }),
      );
    expect((await list()).status).toBe(200);
    await integrationDatabase.user.update({ where: { id: reviewer.id }, data: { role: "USER" } });
    expect((await list()).status).toBe(403);
    await expect(
      getModerationReports(integrationDatabase, actor(reviewer.id), {
        reviewTrack: "FORMAT",
        skip: 0,
        take: 20,
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("getModerationReportQueue varsayılan hattı yetkiye göre çözer ve açık yetkisiz hattı reddeder", async () => {
    const formatReviewer = await createUser("queue_format");
    const legalReviewer = await createUser("queue_legal");
    const both = await createUser("queue_both");
    const formatReporter = await createUser("queue_rep_fmt");
    const legalReporter = await createUser("queue_rep_leg");
    const legacyReporter = await createUser("queue_rep_old");
    const owner = await createUser("queue_owner");
    await integrationDatabase.user.updateMany({
      where: { id: { in: [formatReviewer.id, legalReviewer.id, both.id] } },
      data: { role: "MODERATOR" },
    });
    await grantGammazCapability(formatReporter.id, both.id);
    await grantGammazCapability(legalReporter.id, both.id);
    await grantReviewCapability(formatReviewer.id, "FORMAT_MODERATOR");
    await grantReviewCapability(legalReviewer.id, "LEGAL_REVIEWER");
    await grantReviewCapability(both.id, "FORMAT_MODERATOR");
    await grantReviewCapability(both.id, "LEGAL_REVIEWER");
    const { topic } = await createTopic(owner.id, "Kuyruk varsayılan hattı");
    const formatReport = await createReport(integrationDatabase, actor(formatReporter.id), {
      targetType: "TOPIC",
      targetId: topic.id,
      reason: "TOPIC_CANONICALIZATION_REQUEST",
      details: "Format kuyruğu için kanonik ad önerisi.",
      evidence: { suggestedTitle: "Kuyruk ana adı" },
    });
    const legalReport = await createReport(integrationDatabase, actor(legalReporter.id), {
      targetType: "TOPIC",
      targetId: topic.id,
      reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK",
      details: "Hukuk kuyruğunda incelenmesi gereken bildirim.",
      evidence: { legalRiskCategory: "COMMERCIAL_RISK" },
    });
    await integrationDatabase.report.create({
      data: {
        reporterId: legacyReporter.id,
        targetId: topic.id,
        targetType: "TOPIC",
        reason: "OFF_TOPIC",
        details: "Anayasa öncesi tarihsel bildirim kaydı.",
      },
    });

    const legalDefault = await getModerationReportQueue(
      integrationDatabase,
      actor(legalReviewer.id),
      { status: "OPEN", skip: 0, take: 20 },
    );
    expect(legalDefault.track).toBe("LEGAL");
    expect(legalDefault.availableTracks).toEqual(["LEGAL"]);
    expect(legalDefault.totalItems).toBe(1);
    expect(legalDefault.reports.map((row) => row.id)).toEqual([legalReport.id]);

    const legalExplicit = await getModerationReportQueue(
      integrationDatabase,
      actor(legalReviewer.id),
      { status: "OPEN", reviewTrack: "LEGAL", skip: 0, take: 20 },
    );
    expect(legalExplicit.track).toBe("LEGAL");
    expect(legalExplicit.availableTracks).toEqual(["LEGAL"]);
    expect(legalExplicit.totalItems).toBe(1);
    expect(legalExplicit.reports.map((row) => row.id)).toEqual([legalReport.id]);

    await expect(
      getModerationReportQueue(integrationDatabase, actor(legalReviewer.id), {
        status: "OPEN",
        reviewTrack: "FORMAT",
        skip: 0,
        take: 20,
      }),
    ).rejects.toMatchObject({ code: "MODERATION_CAPABILITY_REQUIRED", status: 403 });

    const formatDefault = await getModerationReportQueue(
      integrationDatabase,
      actor(formatReviewer.id),
      { status: "OPEN", skip: 0, take: 20 },
    );
    expect(formatDefault.track).toBe("FORMAT");
    expect(formatDefault.availableTracks).toEqual(["FORMAT"]);
    expect(formatDefault.totalItems).toBe(1);
    expect(formatDefault.reports.map((row) => row.id)).toEqual([formatReport.id]);

    const formatExplicit = await getModerationReportQueue(
      integrationDatabase,
      actor(formatReviewer.id),
      { status: "OPEN", reviewTrack: "FORMAT", skip: 0, take: 20 },
    );
    expect(formatExplicit.track).toBe("FORMAT");
    expect(formatExplicit.availableTracks).toEqual(["FORMAT"]);
    expect(formatExplicit.totalItems).toBe(1);
    expect(formatExplicit.reports.map((row) => row.id)).toEqual([formatReport.id]);

    await expect(
      getModerationReportQueue(integrationDatabase, actor(formatReviewer.id), {
        status: "OPEN",
        reviewTrack: "LEGAL",
        skip: 0,
        take: 20,
      }),
    ).rejects.toMatchObject({ code: "MODERATION_CAPABILITY_REQUIRED", status: 403 });

    const bothDefault = await getModerationReportQueue(integrationDatabase, actor(both.id), {
      status: "OPEN",
      skip: 0,
      take: 20,
    });
    expect(bothDefault.track).toBe("FORMAT");
    expect(bothDefault.availableTracks).toEqual(["FORMAT", "LEGAL"]);
    expect(bothDefault.totalItems).toBe(1);
    expect(bothDefault.reports.map((row) => row.id)).toEqual([formatReport.id]);

    const bothLegal = await getModerationReportQueue(integrationDatabase, actor(both.id), {
      status: "OPEN",
      reviewTrack: "LEGAL",
      skip: 0,
      take: 20,
    });
    expect(bothLegal.track).toBe("LEGAL");
    expect(bothLegal.availableTracks).toEqual(["FORMAT", "LEGAL"]);
    expect(bothLegal.totalItems).toBe(1);
    expect(bothLegal.reports.map((row) => row.id)).toEqual([legalReport.id]);

    await integrationDatabase.userModerationCapability.updateMany({
      where: { userId: both.id, capability: "FORMAT_MODERATOR", revokedAt: null },
      data: {
        revokedById: both.id,
        revokedAt: new Date(),
        revocationReason: "Format yetkisi geri alındı.",
      },
    });
    const afterFormatRevoked = await getModerationReportQueue(integrationDatabase, actor(both.id), {
      status: "OPEN",
      skip: 0,
      take: 20,
    });
    expect(afterFormatRevoked.track).toBe("LEGAL");
    expect(afterFormatRevoked.availableTracks).toEqual(["LEGAL"]);
    expect(afterFormatRevoked.totalItems).toBe(1);
    expect(afterFormatRevoked.reports.map((row) => row.id)).toEqual([legalReport.id]);
    await expect(
      getModerationReportQueue(integrationDatabase, actor(both.id), {
        status: "OPEN",
        reviewTrack: "FORMAT",
        skip: 0,
        take: 20,
      }),
    ).rejects.toMatchObject({ code: "MODERATION_CAPABILITY_REQUIRED", status: 403 });

    await integrationDatabase.userModerationCapability.updateMany({
      where: { userId: both.id, capability: "LEGAL_REVIEWER", revokedAt: null },
      data: {
        revokedById: both.id,
        revokedAt: new Date(),
        revocationReason: "Hukuk yetkisi de geri alındı.",
      },
    });
    await expect(
      getModerationReportQueue(integrationDatabase, actor(both.id), {
        status: "OPEN",
        skip: 0,
        take: 20,
      }),
    ).rejects.toMatchObject({ code: "MODERATION_CAPABILITY_REQUIRED", status: 403 });

    await integrationDatabase.user.update({
      where: { id: legalReviewer.id },
      data: { role: "USER" },
    });
    await expect(
      getModerationReportQueue(integrationDatabase, actor(legalReviewer.id), {
        status: "OPEN",
        skip: 0,
        take: 20,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    await expect(
      getModerationReportQueue(integrationDatabase, actor(legalReviewer.id), {
        status: "OPEN",
        reviewTrack: "LEGAL",
        skip: 0,
        take: 20,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
  });

  it("getModerationReport çıktısı evaluateReportDetailActions ile tarihsel ve kendi içeriği sınırlarını uygular", async () => {
    const ownerMod = await createUser("detail_owner_mod");
    const otherMod = await createUser("detail_other_mod");
    const otherAuthor = await createUser("detail_other_author");
    const reporter = await createUser("detail_reporter");
    await integrationDatabase.user.updateMany({
      where: { id: { in: [ownerMod.id, otherMod.id] } },
      data: { role: "MODERATOR" },
    });
    await grantGammazCapability(reporter.id, ownerMod.id);
    await grantReviewCapability(ownerMod.id, "FORMAT_MODERATOR");
    await grantReviewCapability(otherMod.id, "FORMAT_MODERATOR");

    const ownTopic = await createTopic(ownerMod.id, "Kendi başlık detayı");
    const otherTopic = await createTopic(otherAuthor.id, "Başka başlık detayı");

    const ownTopicReport = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "TOPIC",
      targetId: ownTopic.topic.id,
      reason: "TOPIC_CANONICALIZATION_REQUEST",
      details: "Kendi başlık için kanonik ad önerisi.",
      evidence: { suggestedTitle: "Başka başlık detayı" },
    });
    const ownEntryReport = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "ENTRY",
      targetId: ownTopic.entry.id,
      reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
      details: "Kendi entry hakkında format bildirimi.",
      evidence: {},
    });
    const otherEntryReport = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "ENTRY",
      targetId: otherTopic.entry.id,
      reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
      details: "Başka yazarın entry bildirimi.",
      evidence: {},
    });
    const legacyReport = await integrationDatabase.report.create({
      data: {
        reporterId: reporter.id,
        targetType: "TOPIC",
        targetId: otherTopic.topic.id,
        reason: "OFF_TOPIC",
        details: "Tarihsel salt okunur bildirim.",
      },
    });

    await decideReport(integrationDatabase, actor(otherMod.id), ownEntryReport.id, "ACCEPTED", {
      resolutionNote: "Format gerekçesi kabul edildi.",
    });
    await setEntryVisibility(integrationDatabase, actor(otherMod.id), ownTopic.entry.id, true, {
      reason: "Format kararına bağlı gizleme işlemi.",
      sourceReportId: ownEntryReport.id,
    });

    const ownerTopicDetail = await getModerationReportDetail(
      integrationDatabase,
      actor(ownerMod.id),
      ownTopicReport.id,
    );
    expect(
      evaluateReportDetailActions({
        report: ownerTopicDetail.report,
        target: ownerTopicDetail.target,
        viewerId: ownerMod.id,
        viewerCanFormat: ownerTopicDetail.viewerCanFormat,
        appliedContentActionType: ownerTopicDetail.appliedContentAction?.actionType ?? null,
      }),
    ).toEqual({
      blockReason: "OWN_CONTENT",
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    });

    const ownerHiddenDetail = await getModerationReportDetail(
      integrationDatabase,
      actor(ownerMod.id),
      ownEntryReport.id,
    );
    expect(ownerHiddenDetail.viewerCanFormat).toBe(true);
    expect(ownerHiddenDetail.appliedContentAction?.actionType).toBe("ENTRY_HIDDEN");
    expect(
      evaluateReportDetailActions({
        report: ownerHiddenDetail.report,
        target: ownerHiddenDetail.target,
        viewerId: ownerMod.id,
        viewerCanFormat: ownerHiddenDetail.viewerCanFormat,
        appliedContentActionType: ownerHiddenDetail.appliedContentAction?.actionType ?? null,
      }),
    ).toEqual({
      blockReason: "OWN_CONTENT",
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    });

    const otherHiddenDetail = await getModerationReportDetail(
      integrationDatabase,
      actor(otherMod.id),
      ownEntryReport.id,
    );
    expect(otherHiddenDetail.appliedContentAction?.actionType).toBe("ENTRY_HIDDEN");
    expect(
      evaluateReportDetailActions({
        report: otherHiddenDetail.report,
        target: otherHiddenDetail.target,
        viewerId: otherMod.id,
        viewerCanFormat: otherHiddenDetail.viewerCanFormat,
        appliedContentActionType: otherHiddenDetail.appliedContentAction?.actionType ?? null,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: true,
      availableContentActions: [],
    });

    const baseCreatedAt = otherHiddenDetail.appliedContentAction!.createdAt.getTime();
    await integrationDatabase.moderationAction.createMany({
      data: Array.from({ length: 19 }, (_, index) => ({
        moderatorId: otherMod.id,
        actionType: "NOTE",
        targetType: "ENTRY",
        targetId: ownTopic.entry.id,
        reason: `Geçmiş sınırı sonraki işlem ${index + 1}.`,
        metadata: {},
        createdAt: new Date(baseCreatedAt + (index + 1) * 1000),
      })),
    });
    const at19Detail = await getModerationReportDetail(
      integrationDatabase,
      actor(otherMod.id),
      ownEntryReport.id,
    );
    expect(at19Detail.moderationActions).toHaveLength(20);
    expect(
      at19Detail.moderationActions.some(
        (action) =>
          action.decisionId === at19Detail.report.decision?.id &&
          action.actionType === "ENTRY_HIDDEN",
      ),
    ).toBe(true);
    expect(at19Detail.appliedContentAction?.actionType).toBe("ENTRY_HIDDEN");

    await integrationDatabase.moderationAction.create({
      data: {
        moderatorId: otherMod.id,
        actionType: "NOTE",
        targetType: "ENTRY",
        targetId: ownTopic.entry.id,
        reason: "Geçmiş sınırı sonraki işlem 20.",
        metadata: {},
        createdAt: new Date(baseCreatedAt + 20_000),
      },
    });
    const at20OtherDetail = await getModerationReportDetail(
      integrationDatabase,
      actor(otherMod.id),
      ownEntryReport.id,
    );
    expect(at20OtherDetail.moderationActions).toHaveLength(20);
    expect(
      at20OtherDetail.moderationActions.some(
        (action) => action.decisionId === at20OtherDetail.report.decision?.id,
      ),
    ).toBe(false);
    expect(at20OtherDetail.appliedContentAction?.actionType).toBe("ENTRY_HIDDEN");
    expect(
      evaluateReportDetailActions({
        report: at20OtherDetail.report,
        target: at20OtherDetail.target,
        viewerId: otherMod.id,
        viewerCanFormat: at20OtherDetail.viewerCanFormat,
        appliedContentActionType: at20OtherDetail.appliedContentAction?.actionType ?? null,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: true,
      availableContentActions: [],
    });

    const at20OwnerDetail = await getModerationReportDetail(
      integrationDatabase,
      actor(ownerMod.id),
      ownEntryReport.id,
    );
    expect(at20OwnerDetail.appliedContentAction?.actionType).toBe("ENTRY_HIDDEN");
    expect(
      evaluateReportDetailActions({
        report: at20OwnerDetail.report,
        target: at20OwnerDetail.target,
        viewerId: ownerMod.id,
        viewerCanFormat: at20OwnerDetail.viewerCanFormat,
        appliedContentActionType: at20OwnerDetail.appliedContentAction?.actionType ?? null,
      }),
    ).toEqual({
      blockReason: "OWN_CONTENT",
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    });

    const apiDetail = await getModerationReport(
      integrationDatabase,
      actor(otherMod.id),
      ownEntryReport.id,
    );
    expect("appliedContentAction" in apiDetail).toBe(false);
    expect("targetSeedProtected" in apiDetail).toBe(false);
    expect("origin" in (apiDetail.target as Record<string, unknown>)).toBe(false);
    expect(ownerTopicDetail.targetSeedProtected).toBe(false);
    expect(ownerHiddenDetail.targetSeedProtected).toBe(false);

    const seedTopic = await createTopic(otherAuthor.id, "Seed koruma başlığı");
    await integrationDatabase.entry.update({
      where: { id: seedTopic.entry.id },
      data: { origin: "SEED" },
    });
    const seedTopicReport = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "TOPIC",
      targetId: seedTopic.topic.id,
      reason: "TOPIC_CANONICALIZATION_REQUEST",
      details: "Seed içeren başlık için kanonik ad önerisi.",
      evidence: { suggestedTitle: "Başka başlık detayı" },
    });
    const seedEntryReport = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "ENTRY",
      targetId: seedTopic.entry.id,
      reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
      details: "Seed entry hakkında format bildirimi.",
      evidence: {},
    });
    await decideReport(integrationDatabase, actor(ownerMod.id), seedTopicReport.id, "ACCEPTED", {
      resolutionNote: "Seed içeren başlıkta yalnız yeniden adlandırma denenir.",
    });
    await decideReport(integrationDatabase, actor(ownerMod.id), seedEntryReport.id, "ACCEPTED", {
      resolutionNote: "Seed entry üzerinde sunucu koruması sınanır.",
    });

    const seedTopicDetail = await getModerationReportDetail(
      integrationDatabase,
      actor(ownerMod.id),
      seedTopicReport.id,
    );
    expect(seedTopicDetail.targetSeedProtected).toBe(true);
    expect(
      evaluateReportDetailActions({
        report: seedTopicDetail.report,
        target: seedTopicDetail.target,
        viewerId: ownerMod.id,
        viewerCanFormat: seedTopicDetail.viewerCanFormat,
        appliedContentActionType: seedTopicDetail.appliedContentAction?.actionType ?? null,
        targetSeedProtected: seedTopicDetail.targetSeedProtected,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: true,
      canRestoreHiddenEntry: false,
      availableContentActions: ["TOPIC_RENAMED"],
    });

    const seedEntryDetail = await getModerationReportDetail(
      integrationDatabase,
      actor(ownerMod.id),
      seedEntryReport.id,
    );
    expect(seedEntryDetail.targetSeedProtected).toBe(true);
    expect(
      evaluateReportDetailActions({
        report: seedEntryDetail.report,
        target: seedEntryDetail.target,
        viewerId: ownerMod.id,
        viewerCanFormat: seedEntryDetail.viewerCanFormat,
        appliedContentActionType: seedEntryDetail.appliedContentAction?.actionType ?? null,
        targetSeedProtected: seedEntryDetail.targetSeedProtected,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    });

    await renameTopic(integrationDatabase, actor(ownerMod.id), seedTopic.topic.id, {
      title: "Seed koruma yeni ad",
      reason: "Seed içeren başlıkta yeniden adlandırma uygula.",
      sourceReportId: seedTopicReport.id,
    });
    const renamedSeedDetail = await getModerationReportDetail(
      integrationDatabase,
      actor(ownerMod.id),
      seedTopicReport.id,
    );
    expect(renamedSeedDetail.appliedContentAction?.actionType).toBe("TOPIC_RENAMED");
    const renameBaseCreatedAt = renamedSeedDetail.appliedContentAction!.createdAt.getTime();
    await integrationDatabase.moderationAction.createMany({
      data: Array.from({ length: 20 }, (_, index) => ({
        moderatorId: ownerMod.id,
        actionType: "NOTE",
        targetType: "TOPIC",
        targetId: seedTopic.topic.id,
        reason: `Yeniden adlandırma sonrası işlem ${index + 1}.`,
        metadata: {},
        createdAt: new Date(renameBaseCreatedAt + (index + 1) * 1000),
      })),
    });
    const renamedAfter20 = await getModerationReportDetail(
      integrationDatabase,
      actor(ownerMod.id),
      seedTopicReport.id,
    );
    expect(renamedAfter20.moderationActions).toHaveLength(20);
    expect(
      renamedAfter20.moderationActions.some(
        (action) => action.decisionId === renamedAfter20.report.decision?.id,
      ),
    ).toBe(false);
    expect(renamedAfter20.appliedContentAction?.actionType).toBe("TOPIC_RENAMED");
    const seedApiDetail = await getModerationReport(
      integrationDatabase,
      actor(ownerMod.id),
      seedEntryReport.id,
    );
    expect("appliedContentAction" in seedApiDetail).toBe(false);
    expect("targetSeedProtected" in seedApiDetail).toBe(false);
    expect("origin" in (seedApiDetail.target as Record<string, unknown>)).toBe(false);

    const otherOpenDetail = await getModerationReportDetail(
      integrationDatabase,
      actor(ownerMod.id),
      otherEntryReport.id,
    );
    expect(
      evaluateReportDetailActions({
        report: otherOpenDetail.report,
        target: otherOpenDetail.target,
        viewerId: ownerMod.id,
        viewerCanFormat: otherOpenDetail.viewerCanFormat,
        appliedContentActionType: otherOpenDetail.appliedContentAction?.actionType ?? null,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: true,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    });

    await decideReport(integrationDatabase, actor(ownerMod.id), otherEntryReport.id, "ACCEPTED", {
      resolutionNote: "İçerik işlemi adımı için kabul edildi.",
    });
    const otherAcceptedDetail = await getModerationReportDetail(
      integrationDatabase,
      actor(ownerMod.id),
      otherEntryReport.id,
    );
    expect(
      evaluateReportDetailActions({
        report: otherAcceptedDetail.report,
        target: otherAcceptedDetail.target,
        viewerId: ownerMod.id,
        viewerCanFormat: otherAcceptedDetail.viewerCanFormat,
        appliedContentActionType: otherAcceptedDetail.appliedContentAction?.actionType ?? null,
      }),
    ).toEqual({
      blockReason: null,
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: true,
      canRestoreHiddenEntry: false,
      availableContentActions: ["ENTRY_HIDDEN", "ENTRY_MOVED"],
    });

    const legacyDetail = await getModerationReportDetail(
      integrationDatabase,
      actor(ownerMod.id),
      legacyReport.id,
    );
    expect(legacyDetail.appliedContentAction).toBeNull();
    expect(
      evaluateReportDetailActions({
        report: legacyDetail.report,
        target: legacyDetail.target,
        viewerId: ownerMod.id,
        viewerCanFormat: legacyDetail.viewerCanFormat,
        appliedContentActionType: legacyDetail.appliedContentAction?.actionType ?? null,
      }),
    ).toEqual({
      blockReason: "LEGACY_REPORT",
      canDecide: false,
      canLookupCanonicalMerge: false,
      canApplyContentAction: false,
      canRestoreHiddenEntry: false,
      availableContentActions: [],
    });
  });

  it("tarihsel bildirime salt okunur erişim korunur ve ek yetkisi olmayan moderatörün ilişkili listesi sınırlıdır", async () => {
    const author = await createUser("archive_owner");
    const reporter = await createUser("archive_report");
    const other = await createUser("archive_old");
    const reviewer = await createUser("archive_review");
    await integrationDatabase.user.update({
      where: { id: reviewer.id },
      data: { role: "MODERATOR" },
    });
    await grantGammazCapability(reporter.id, reviewer.id);
    const { topic } = await createTopic(author.id, "Bildirim arşivi örneği");
    const legacy = await integrationDatabase.report.create({
      data: {
        reporterId: other.id,
        targetId: topic.id,
        targetType: "TOPIC",
        reason: "OFF_TOPIC",
        details: "Eski bir örnek bildirim",
      },
    });
    const active = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "TOPIC",
      targetId: topic.id,
      reason: "TOPIC_CANONICALIZATION_REQUEST",
      details: "Kanonik başlık için eski bir ad önerildi.",
      evidence: { suggestedTitle: "Arşiv örneği" },
    });
    const view = () => getModerationReport(integrationDatabase, actor(reviewer.id), legacy.id);
    await expect(
      getModerationDashboard(integrationDatabase, actor(reviewer.id)),
    ).resolves.toMatchObject({ openReports: 1, reports24h: 1 });
    expect((await view()).relatedReports.map((row) => row.id)).toEqual([legacy.id]);
    await expect(
      getModerationReports(integrationDatabase, actor(reviewer.id), { skip: 0, take: 20 }),
    ).rejects.toMatchObject({ status: 403 });
    await grantReviewCapability(reviewer.id, "FORMAT_MODERATOR");
    expect((await view()).relatedReports.map((row) => row.id).sort()).toEqual(
      [legacy.id, active.id].sort(),
    );
    await expect(
      getModerationDashboard(integrationDatabase, actor(reviewer.id)),
    ).resolves.toMatchObject({ openReports: 2, reports24h: 2 });
    const [format, total] = await getModerationReports(integrationDatabase, actor(reviewer.id), {
      reviewTrack: "FORMAT",
      skip: 0,
      take: 20,
    });
    expect([format.map((row) => row.id), total]).toEqual([[active.id], 1]);
    const [onlyOld, oldTotal] = await getModerationReports(
      integrationDatabase,
      actor(reviewer.id),
      { reason: "OFF_TOPIC", skip: 0, take: 20 },
    );
    expect([onlyOld.map((row) => row.id), oldTotal]).toEqual([[legacy.id], 1]);
    await expect(
      decideReport(integrationDatabase, actor(reviewer.id), legacy.id, "REJECTED", {
        resolutionNote: "Tarihsel kayıt değiştirilemez.",
      }),
    ).rejects.toMatchObject({ code: "LEGACY_REPORT_READ_ONLY" });
  });

  it("lists, inspects and resolves reports with immutable history and dashboard counts", async () => {
    const reporter = await createUser("reporter_two");
    const author = await createUser("report_target");
    const moderator = await createUser("moderator_one");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await grantGammazCapability(reporter.id, moderator.id);
    await Promise.all([
      grantReviewCapability(moderator.id, "FORMAT_MODERATOR"),
      grantReviewCapability(moderator.id, "LEGAL_REVIEWER"),
    ]);
    const created = await createTopic(author.id, "Moderasyon Bildirimi");
    const report = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "TOPIC",
      targetId: created.topic.id,
      reason: "TOPIC_CANONICALIZATION_REQUEST",
      details: "Başlık kategori dışında değerlendiriliyor.",
      evidence: { suggestedTitle: "moderasyon bildirimi" },
    });
    const moderatorActor = actor(moderator.id);
    const [reports, total] = await getModerationReports(integrationDatabase, moderatorActor, {
      status: "OPEN",
      targetType: "TOPIC",
      reporterUsername: reporter.usernameNormalized,
      skip: 0,
      take: 20,
    });
    expect(total).toBe(1);
    expect(reports[0]?.id).toBe(report.id);
    await expect(
      getModerationReport(integrationDatabase, moderatorActor, report.id),
    ).resolves.toMatchObject({ report: { id: report.id }, target: { id: created.topic.id } });
    await expect(
      decideReport(integrationDatabase, moderatorActor, report.id, "RESOLVED", {
        resolutionNote: "İçerik incelendi ve gerekli işlem tamamlandı.",
      }),
    ).resolves.toMatchObject({ status: "RESOLVED", handledById: moderator.id });
    const rejectedReport = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "TOPIC",
      targetId: created.topic.id,
      reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK",
      details: "Başlıkta incelenmesi gereken olası bir ticari risk bulunuyor.",
      evidence: { legalRiskCategory: "COMMERCIAL_RISK" },
    });
    await expect(
      decideReport(integrationDatabase, moderatorActor, rejectedReport.id, "REJECTED", {
        resolutionNote: "İnceleme sonucunda bildirim gerekçesi doğrulanamadı.",
      }),
    ).resolves.toMatchObject({ status: "REJECTED", handledById: moderator.id });
    expect(
      await integrationDatabase.moderationAction.count({ where: { reportId: { not: null } } }),
    ).toBe(2);
    expect(await integrationDatabase.gammazDecision.count()).toBe(2);
    expect(
      await integrationDatabase.outboxEvent.count({ where: { eventType: "moderation.completed" } }),
    ).toBe(2);
    const dashboard = await getModerationDashboard(integrationDatabase, moderatorActor);
    expect(dashboard).toMatchObject({ openReports: 0, reports24h: 2, actions24h: 2 });
    const [auditLogs, auditTotal] = await getAuditLogs(integrationDatabase, moderatorActor, {
      action: "moderation.completed",
      skip: 0,
      take: 20,
    });
    expect(auditTotal).toBe(2);
    expect(auditLogs.map((log) => log.entityId)).toEqual(
      expect.arrayContaining([report.id, rejectedReport.id]),
    );
    const action = await integrationDatabase.moderationAction.findFirstOrThrow();
    await expect(
      integrationDatabase.moderationAction.update({
        where: { id: action.id },
        data: { reason: "Bu kayıt değiştirilemez olmalıdır." },
      }),
    ).rejects.toThrow(/append-only/);
  });

  it("commits exactly one decision when resolve and reject race", async () => {
    const reporter = await createUser("decision_race_reporter");
    const author = await createUser("decision_race_author");
    const resolver = await createUser("decision_race_resolver");
    const rejecter = await createUser("decision_race_rejecter");
    await integrationDatabase.user.updateMany({
      where: { id: { in: [resolver.id, rejecter.id] } },
      data: { role: "MODERATOR" },
    });
    await grantGammazCapability(reporter.id, resolver.id);
    await Promise.all([
      grantReviewCapability(resolver.id, "FORMAT_MODERATOR"),
      grantReviewCapability(rejecter.id, "FORMAT_MODERATOR"),
    ]);
    const created = await createTopic(author.id, "Eşzamanlı Bildirim Kararı");
    const report = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "TOPIC",
      targetId: created.topic.id,
      reason: "TOPIC_CANONICALIZATION_REQUEST",
      details: "Başlık için daha açık bir kanonik adres öneriliyor.",
      evidence: { suggestedTitle: "eşzamanlı bildirim kararı" },
    });

    let signalRowLocked = () => {};
    const rowLocked = new Promise<void>((resolve) => {
      signalRowLocked = resolve;
    });
    let releaseRowLock = () => {};
    const rowLockRelease = new Promise<void>((resolve) => {
      releaseRowLock = resolve;
    });
    const blocker = integrationDatabase.$transaction(async (transaction) => {
      await transaction.$queryRaw`
        SELECT "id" FROM "reports"
        WHERE "id" = CAST(${report.id} AS uuid)
        FOR UPDATE
      `;
      signalRowLocked();
      await rowLockRelease;
    });
    await rowLocked;

    const decisionPromises = [
      decideReport(integrationDatabase, actor(resolver.id), report.id, "RESOLVED", {
        resolutionNote: "Eşzamanlı incelemede bildirim doğrulandı.",
      }),
      decideReport(integrationDatabase, actor(rejecter.id), report.id, "REJECTED", {
        resolutionNote: "Eşzamanlı incelemede bildirim reddedildi.",
      }),
    ];
    const decisionsResult = Promise.allSettled(decisionPromises);
    let blockingError: unknown;
    try {
      await waitForBlockedReportUpdates(2);
    } catch (error) {
      blockingError = error;
    } finally {
      releaseRowLock();
      await blocker;
    }
    const decisions = await decisionsResult;
    if (blockingError) throw blockingError;

    const fulfilled = decisions.filter(
      (decision): decision is PromiseFulfilledResult<Awaited<(typeof decisionPromises)[number]>> =>
        decision.status === "fulfilled",
    );
    expect(fulfilled).toHaveLength(1);
    const winner = fulfilled[0];
    if (!winner) throw new Error("Expected one report decision to commit.");
    expect(decisions.find((decision) => decision.status === "rejected")).toMatchObject({
      reason: { code: "REPORT_ALREADY_OPEN", status: 409 },
    });
    const stored = await integrationDatabase.report.findUniqueOrThrow({
      where: { id: report.id },
    });
    expect(stored).toMatchObject({
      status: winner.value.status,
      handledById: winner.value.handledById,
      resolutionNote: winner.value.resolutionNote,
    });
    expect(
      await integrationDatabase.moderationAction.count({
        where: {
          reportId: report.id,
          actionType: { in: ["GAMMAZ_REASON_ACCEPTED", "GAMMAZ_REASON_REJECTED"] },
        },
      }),
    ).toBe(1);
    expect(await integrationDatabase.gammazDecision.count({ where: { reportId: report.id } })).toBe(
      1,
    );
    expect(
      await integrationDatabase.auditLog.count({
        where: { action: "moderation.completed", entityId: report.id },
      }),
    ).toBe(1);
    expect(
      await integrationDatabase.outboxEvent.count({
        where: {
          eventType: "moderation.completed",
          aggregateType: "Report",
          aggregateId: report.id,
        },
      }),
    ).toBe(1);
  });

  it("hides, restores, renames, moves and merges content with exact counters and events", async () => {
    const author = await createUser("moderated_writer");
    const reporter = await createUser("content_reporter");
    const moderator = await createUser("moderator_two");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await grantReviewCapability(moderator.id, "FORMAT_MODERATOR");
    await grantGammazCapability(reporter.id, moderator.id);
    const moderatorActor = actor(moderator.id);
    const source = await createTopic(author.id, "Kaynak Moderasyon Başlığı");
    const target = await createTopic(author.id, "Hedef Moderasyon Başlığı");
    const reason = { reason: "Moderasyon politikası gereği yapılan işlem." };
    const report = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "TOPIC",
      targetId: source.topic.id,
      reason: "TOPIC_CANONICALIZATION_REQUEST",
      details: "Başlık başka bir kanonik adrese taşınmalıdır.",
      evidence: { suggestedTitle: "hedef moderasyon başlığı" },
    });

    await setEntryVisibility(integrationDatabase, moderatorActor, source.entry.id, true, reason);
    expect(
      await integrationDatabase.topic.findUniqueOrThrow({ where: { id: source.topic.id } }),
    ).toMatchObject({ entryCount: 0, lastEntryAt: null });
    await setEntryVisibility(integrationDatabase, moderatorActor, source.entry.id, false, reason);
    expect(
      await integrationDatabase.topic.findUniqueOrThrow({ where: { id: source.topic.id } }),
    ).toMatchObject({ entryCount: 1 });

    await setTopicVisibility(integrationDatabase, moderatorActor, source.topic.id, true, reason);
    await setTopicVisibility(integrationDatabase, moderatorActor, source.topic.id, false, reason);
    await renameTopic(integrationDatabase, moderatorActor, source.topic.id, {
      title: "Yeniden Adlandırılan Başlık",
      ...reason,
    });
    expect(
      await integrationDatabase.topicAlias.findUnique({
        where: { normalizedTitle: "kaynak moderasyon başlığı" },
      }),
    ).toMatchObject({ topicId: source.topic.id });

    await moveEntry(integrationDatabase, moderatorActor, source.entry.id, {
      targetTopicId: target.topic.id,
      ...reason,
    });
    expect(
      await integrationDatabase.topic.findUniqueOrThrow({ where: { id: source.topic.id } }),
    ).toMatchObject({ entryCount: 0 });
    expect(
      await integrationDatabase.topic.findUniqueOrThrow({ where: { id: target.topic.id } }),
    ).toMatchObject({ entryCount: 2 });

    await mergeTopic(integrationDatabase, moderatorActor, source.topic.id, {
      targetTopicId: target.topic.id,
      ...reason,
    });
    expect(
      await integrationDatabase.topic.findUniqueOrThrow({ where: { id: source.topic.id } }),
    ).toMatchObject({ status: "MERGED", mergedIntoId: target.topic.id, entryCount: 0 });
    expect(
      await integrationDatabase.outboxEvent.findMany({
        where: {
          eventType: {
            in: [
              "entry.hidden",
              "entry.restored",
              "topic.hidden",
              "topic.restored",
              "topic.renamed",
              "entry.moved",
              "topic.merged",
            ],
          },
        },
      }),
    ).toHaveLength(7);
    const [standalone] = await getAuditLogs(integrationDatabase, moderatorActor, {
      requestId: moderatorActor.requestId,
      skip: 0,
      take: 20,
    });
    expect(standalone.map(({ action }) => action)).toEqual(
      expect.arrayContaining([
        "entry.hidden",
        "entry.moved",
        "entry.restored",
        "topic.hidden",
        "topic.restored",
        "topic.renamed",
        "topic.merged",
      ]),
    );
    const hideAudit = await integrationDatabase.auditLog.findFirstOrThrow({
      where: { action: "entry.hidden", entityId: source.entry.id },
    });
    expect(hideAudit).toMatchObject({
      actorId: moderatorActor.actorId,
      requestId: moderatorActor.requestId,
      createdAt: expect.any(Date),
      metadata: {
        actorKind: "HUMAN",
        before: { status: "ACTIVE" },
        after: { status: "HIDDEN" },
        reason: reason.reason,
        topicId: source.topic.id,
      },
    });
    await expect(
      integrationDatabase.outboxEvent.findFirstOrThrow({
        where: { eventType: "entry.hidden", aggregateId: source.entry.id },
      }),
    ).resolves.toMatchObject({
      actorId: moderatorActor.actorId,
      actorKind: "HUMAN",
      requestId: moderatorActor.requestId,
      payload: {
        before: { status: "ACTIVE" },
        after: { status: "HIDDEN" },
        reason: reason.reason,
      },
    });
    expect(
      (await getModerationReport(integrationDatabase, moderatorActor, report.id)).moderationActions
        .length,
    ).toBeGreaterThanOrEqual(4);
  });

  it("enforces moderator/admin object authorization, revokes sessions and changes roles", async () => {
    const moderator = await createUser("moderator_three");
    const admin = await createUser("admin_one");
    const user = await createUser("moderated_user");
    const secondModerator = await createUser("moderator_target");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await integrationDatabase.user.update({
      where: { id: secondModerator.id },
      data: { role: "MODERATOR" },
    });
    await integrationDatabase.user.update({ where: { id: admin.id }, data: { role: "ADMIN" } });
    await integrationDatabase.session.create({
      data: {
        userId: user.id,
        tokenHash: "moderation-session-token-hash",
        csrfTokenHash: "moderation-session-csrf-hash",
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const reason = { reason: "Kullanıcı davranışı moderasyon politikasını ihlal ediyor." };
    await setUserSuspension(integrationDatabase, actor(moderator.id), user.id, true, reason);
    expect(
      await integrationDatabase.session.findFirstOrThrow({ where: { userId: user.id } }),
    ).toMatchObject({ revokedAt: expect.any(Date) });
    await setUserSuspension(integrationDatabase, actor(moderator.id), user.id, false, reason);
    await expect(
      setUserSuspension(integrationDatabase, actor(moderator.id), admin.id, true, reason),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    await expect(
      setUserSuspension(integrationDatabase, actor(moderator.id), secondModerator.id, true, reason),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    await setUserSuspension(integrationDatabase, actor(admin.id), secondModerator.id, true, reason);
    await setUserSuspension(
      integrationDatabase,
      actor(admin.id),
      secondModerator.id,
      false,
      reason,
    );

    await setModeratorRole(integrationDatabase, actor(admin.id), user.id, true, reason);
    expect(
      await integrationDatabase.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({ role: "MODERATOR" });
    await setModeratorRole(integrationDatabase, actor(admin.id), user.id, false, reason);
    expect(
      await integrationDatabase.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({ role: "USER" });
    await expect(
      setModeratorRole(integrationDatabase, actor(moderator.id), user.id, true, reason),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    await expect(
      setModeratorRole(integrationDatabase, actor(admin.id), admin.id, true, reason),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    await expect(getModerationDashboard(integrationDatabase, actor(user.id))).rejects.toMatchObject(
      { code: "FORBIDDEN", status: 403 },
    );
    expect(
      await integrationDatabase.outboxEvent.count({ where: { eventType: "user.role_changed" } }),
    ).toBe(2);
    expect(
      await integrationDatabase.outboxEvent.count({ where: { eventType: "user.suspended" } }),
    ).toBe(2);
    expect(
      await integrationDatabase.outboxEvent.count({ where: { eventType: "user.unsuspended" } }),
    ).toBe(2);
  });

  it("rejects moderator grants to agents with an explicit application error and no side effects", async () => {
    const admin = await createUser("agent_role_guard_admin");
    const agent = await createUser("agent_role_guard_target");
    await integrationDatabase.user.update({ where: { id: admin.id }, data: { role: "ADMIN" } });
    await integrationDatabase.user.update({
      where: { id: agent.id },
      data: { kind: "AGENT", loginDisabled: true },
    });
    expect(
      await integrationDatabase.user.findUniqueOrThrow({ where: { id: agent.id } }),
    ).toMatchObject({
      kind: "AGENT",
      role: "USER",
      writerApproved: true,
    });
    const reason = { reason: "M2 ajan moderatör rol sınırı doğrulanıyor." };

    await expect(
      setModeratorRole(integrationDatabase, actor(admin.id), agent.id, true, reason),
    ).rejects.toMatchObject({ code: "AGENT_MODERATION_NOT_ENABLED", status: 409 });
    expect(
      await integrationDatabase.user.findUniqueOrThrow({ where: { id: agent.id } }),
    ).toMatchObject({
      role: "USER",
    });
    expect(await integrationDatabase.moderationAction.count()).toBe(0);
    expect(await integrationDatabase.auditLog.count()).toBe(0);
    expect(await integrationDatabase.outboxEvent.count()).toBe(0);
  });

  it("prevents an agent claiming admin context from revoking a human admin capability", async () => {
    const target = await createUser("agent_revoke_human_target");
    const agent = await createUser("agent_revoke_privileged_actor");
    await integrationDatabase.user.update({ where: { id: target.id }, data: { role: "ADMIN" } });
    // DB kısıtı AGENT rolünü USER tutar; context'in sahte ADMIN iddiasına güvenilmez.
    await integrationDatabase.user.update({
      where: { id: agent.id },
      data: { kind: "AGENT", loginDisabled: true },
    });
    const capability = await grantGammazCapability(target.id);
    const agentActor: ActorContext = { ...actor(agent.id), actorKind: "AGENT", actorRole: "ADMIN" };

    await expect(
      setUserModerationCapability(integrationDatabase, agentActor, target.id, "GAMMAZ", false, {
        reason: "Agent aktörün insan capability iptalini reddetme kontrolü.",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    expect(
      await integrationDatabase.userModerationCapability.findUniqueOrThrow({
        where: { id: capability.id },
      }),
    ).toMatchObject({ revokedAt: null });
    expect(await userHasModerationCapability(integrationDatabase, target.id, "GAMMAZ")).toBe(true);
    expect(await integrationDatabase.moderationAction.count()).toBe(0);
    expect(await integrationDatabase.auditLog.count()).toBe(0);
    expect(await integrationDatabase.outboxEvent.count()).toBe(0);
  });

  it.each(["ADMIN", "MODERATOR"] as const)(
    "prevents an AGENT claiming %s context from suspending a human account",
    async (role) => {
      const target = await createUser(`agent_suspend_human_${role.toLowerCase()}`);
      const agent = await createUser(`agent_suspend_actor_${role.toLowerCase()}`);
      await integrationDatabase.user.update({
        where: { id: agent.id },
        data: { kind: "AGENT", loginDisabled: true },
      });
      const agentActor: ActorContext = { ...actor(agent.id), actorKind: "AGENT", actorRole: role };
      await expect(
        setUserSuspension(integrationDatabase, agentActor, target.id, true, {
          reason: "Agent aktörün insan hesabını askıya alması reddedilmeli.",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
      expect(
        await integrationDatabase.user.findUniqueOrThrow({ where: { id: target.id } }),
      ).toMatchObject({
        status: "ACTIVE",
      });
      expect(await integrationDatabase.moderationAction.count()).toBe(0);
      expect(await integrationDatabase.auditLog.count()).toBe(0);
      expect(await integrationDatabase.outboxEvent.count()).toBe(0);
    },
  );

  it("hukuk kararına bağlı yazı gizlemede denetim satırı ve toplam güncel yetkiyi izler", async () => {
    const db = integrationDatabase;
    const admin = await createUser("audit_entry_admin");
    const reviewer = await createUser("audit_entry_legal");
    const reporter = await createUser("audit_entry_sender");
    const owner = await createUser("audit_entry_owner");
    await db.user.update({ where: { id: admin.id }, data: { role: "ADMIN" } });
    await db.user.update({ where: { id: reviewer.id }, data: { role: "MODERATOR" } });
    await grantReviewCapability(admin.id, "FORMAT_MODERATOR");
    await grantReviewCapability(reviewer.id, "LEGAL_REVIEWER", admin.id);
    await grantGammazCapability(reporter.id, admin.id);
    const { entry } = await createTopic(owner.id);
    const report = await createReport(db, actor(reporter.id), {
      targetType: "ENTRY",
      targetId: entry.id,
      reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK",
      details: "Deneme yazısı için hukuki inceleme gerekiyor.",
      evidence: { legalRiskCategory: "COMMERCIAL_RISK" },
    });
    await decideReport(db, actor(reviewer.id), report.id, "ACCEPTED", {
      resolutionNote: "Deneme yazısı hakkında gerekçe kabul edildi.",
    });
    const legal: ActorContext = { ...actor(reviewer.id), actorRole: "MODERATOR" };
    await setEntryVisibility(db, legal, entry.id, true, {
      sourceReportId: report.id,
      reason: "Yazı hukuk incelemesi sonucunda gizlendi.",
    });
    const read = (viewer: ActorContext) =>
      getAuditLogs(db, viewer, {
        requestId: legal.requestId,
        action: "entry.hidden",
        skip: 0,
        take: 1,
      });
    const [rows, total] = await read(legal);
    expect(total).toBe(1);
    expect(rows).toMatchObject([{ entityId: entry.id, action: "entry.hidden" }]);
    await expect(read(actor(admin.id))).resolves.toEqual([[], 0]);

    await setModeratorRole(db, actor(admin.id), reviewer.id, false, {
      reason: "Deneme sırasında moderatörlük kaldırıldı.",
    });
    await expect(read(legal)).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    await grantReviewCapability(admin.id, "LEGAL_REVIEWER");
    await expect(read(actor(admin.id))).resolves.toEqual([rows, total]);
  });

  it.each(["karar", "içerik", "ön denetim"] as const)(
    "rol geri alınırken bekleyen %s eski yetkiyle tamamlanamaz",
    async (operation) => {
      const db = integrationDatabase;
      const admin = await createUser("demotion_admin");
      const reviewer = await createUser("demotion_reviewer");
      const reporter = await createUser("demotion_reporter");
      const owner = await createUser("demotion_owner");
      await db.user.update({ where: { id: admin.id }, data: { role: "ADMIN" } });
      await db.user.update({ where: { id: reviewer.id }, data: { role: "MODERATOR" } });
      await grantReviewCapability(reviewer.id, "FORMAT_MODERATOR", admin.id);
      await grantGammazCapability(reporter.id, admin.id);
      const { topic } = await createTopic(owner.id, "Eşzamanlı rol düşürme");
      const report = await createReport(db, actor(reporter.id), {
        targetType: "TOPIC",
        targetId: topic.id,
        reason: "TOPIC_CANONICALIZATION_REQUEST",
        details: "Başlıkta düzeltme talebi örneği.",
        evidence: { suggestedTitle: "Başlık adı önerisi" },
      });
      const stale = { ...actor(reviewer.id), actorRole: "MODERATOR" as const };
      const reason = "Rol değişimiyle eşzamanlı inceleme denemesi.";
      const run = () => {
        if (operation === "karar")
          return decideReport(db, stale, report.id, "REJECTED", { resolutionNote: reason });
        if (operation === "içerik")
          return setTopicVisibility(db, stale, topic.id, true, { reason });
        return authorizeModerationCommand(db, stale, { reportDecisionId: report.id });
      };
      const blocker = await holdUserRowLock(reviewer.id);
      const demotion = setModeratorRole(db, actor(admin.id), reviewer.id, false, { reason });
      void demotion.catch(() => undefined);
      try {
        await waitForBlockedUserUpdate();
        const command = run().then(
          () => null,
          (error: unknown) => error,
        );
        await waitForBlockedUserMutationLock();
        await blocker.release();
        await expect(demotion).resolves.toMatchObject({ role: "USER" });
        await expect(command).resolves.toMatchObject({ code: "FORBIDDEN", status: 403 });
      } finally {
        await blocker.release();
        await demotion;
      }
      expect(await db.gammazDecision.count()).toBe(0);
      expect(await db.moderationAction.count({ where: { moderatorId: reviewer.id } })).toBe(0);
      expect(
        await db.topic.findUnique({ where: { id: topic.id }, select: { status: true } }),
      ).toEqual({ status: "ACTIVE" });
    },
  );

  it("serializes review-capability revocation ahead of a concurrent moderation write", async () => {
    const admin = await createUser("role_race_admin");
    const moderator = await createUser("role_race_moderator");
    const author = await createUser("role_race_author");
    await integrationDatabase.user.update({
      where: { id: admin.id },
      data: { role: "ADMIN" },
    });
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    const capability = await grantReviewCapability(moderator.id, "FORMAT_MODERATOR", admin.id);
    const created = await createTopic(author.id, "Capability iptali yarış başlığı");
    const reason = {
      reason: "Capability geçişi ile moderasyon yazısı birlikte serileştirilmelidir.",
    };
    const heldRow = await holdModerationCapabilityRowLock(capability.id);
    const revocationOutcome = setUserModerationCapability(
      integrationDatabase,
      actor(admin.id),
      moderator.id,
      "FORMAT_MODERATOR",
      false,
      reason,
    ).then(
      () => ({ status: "fulfilled" as const }),
      (rejection: unknown) => ({ status: "rejected" as const, reason: rejection }),
    );

    try {
      await waitForBlockedCapabilityUpdate();
      const moderationOutcome = setTopicVisibility(
        integrationDatabase,
        actor(moderator.id),
        created.topic.id,
        true,
        reason,
      ).then(
        () => ({ status: "fulfilled" as const }),
        (rejection: unknown) => ({ status: "rejected" as const, reason: rejection }),
      );
      await waitForBlockedUserMutationLock();
      await heldRow.release();

      expect(await revocationOutcome).toEqual({ status: "fulfilled" });
      expect(await moderationOutcome).toMatchObject({
        status: "rejected",
        reason: { code: "MODERATION_CAPABILITY_REQUIRED", status: 403 },
      });
    } finally {
      await heldRow.release();
    }

    expect(
      await integrationDatabase.user.findUniqueOrThrow({ where: { id: moderator.id } }),
    ).toMatchObject({ role: "MODERATOR", status: "ACTIVE" });
    await expect(
      userHasModerationCapability(integrationDatabase, moderator.id, "FORMAT_MODERATOR"),
    ).resolves.toBe(false);
    expect(
      await integrationDatabase.topic.findUniqueOrThrow({ where: { id: created.topic.id } }),
    ).toMatchObject({ status: "ACTIVE" });
    expect(
      await integrationDatabase.moderationAction.count({
        where: { moderatorId: moderator.id, actionType: "TOPIC_HIDDEN" },
      }),
    ).toBe(0);
    expect(
      await integrationDatabase.outboxEvent.count({
        where: { actorId: moderator.id, eventType: "topic.hidden" },
      }),
    ).toBe(0);
  });

  it("stores and replays the first idempotent response without executing twice", async () => {
    const writer = await createUser("idempotent_writer");
    const input = {
      actorId: writer.id,
      route: "/api/v1/topics",
      key: randomUUID(),
      requestBody: { title: "Tekrarsız Başlık", entryBody: "Yeterince uzun bir ilk entry." },
    };
    let executions = 0;
    const execute = async () => {
      executions += 1;
      return { status: 201, body: { topicId: randomUUID() } } as const;
    };

    const first = await executeIdempotently(integrationDatabase, input, execute);
    const replay = await executeIdempotently(integrationDatabase, input, execute);

    expect(first).toMatchObject({ status: 201, replayed: false });
    expect(replay).toEqual({ ...first, replayed: true });
    expect(executions).toBe(1);
    expect(await integrationDatabase.idempotencyRecord.count()).toBe(1);
  });

  it("serializes concurrent idempotent requests and rejects key reuse with another body", async () => {
    const writer = await createUser("idempotent_race_writer");
    const key = randomUUID();
    const input = {
      actorId: writer.id,
      route: "/api/v1/reports",
      key,
      requestBody: { targetType: "ENTRY", targetId: randomUUID(), reason: "OTHER" },
    };
    let executions = 0;
    const execute = async () => {
      executions += 1;
      return { status: 201, body: { reportId: randomUUID() } } as const;
    };

    const results = await Promise.all([
      executeIdempotently(integrationDatabase, input, execute),
      executeIdempotently(integrationDatabase, input, execute),
    ]);

    expect(executions).toBe(1);
    expect(results.filter((result) => result.replayed)).toHaveLength(1);
    expect(results[0]?.body).toEqual(results[1]?.body);
    await expect(
      executeIdempotently(
        integrationDatabase,
        { ...input, requestBody: { ...input.requestBody, reason: "SPAM" } },
        execute,
      ),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT", status: 409 });
    expect(executions).toBe(1);
  });

  it("expires an idempotency record after 24 hours", async () => {
    const writer = await createUser("idempotent_expiry_writer");
    const now = new Date("2026-07-17T09:00:00.000Z");
    const input = {
      actorId: writer.id,
      route: "/api/v1/topics",
      key: randomUUID(),
      requestBody: { title: "Süreli kayıt" },
      now,
    };
    let executions = 0;
    const execute = async () => {
      executions += 1;
      return { status: 201, body: { execution: executions } } as const;
    };

    await executeIdempotently(integrationDatabase, input, execute);
    const afterExpiry = await executeIdempotently(
      integrationDatabase,
      { ...input, now: new Date(now.getTime() + 24 * 60 * 60 * 1000 + 1) },
      execute,
    );

    expect(afterExpiry).toEqual({ status: 201, body: { execution: 2 }, replayed: false });
    expect(executions).toBe(2);
    expect(await integrationDatabase.idempotencyRecord.count()).toBe(1);
  });

  it("rolls back the domain mutation when idempotency persistence fails", async () => {
    const writer = await createUser("idempotency_atomic_writer");
    const key = randomUUID();
    const route = "/api/v1/topics";
    const windowStart = new Date("2026-07-17T10:00:00.000Z");
    const keyHash = `atomic-${randomUUID()}`;

    await expect(
      executeIdempotently(
        integrationDatabase,
        {
          actorId: writer.id,
          route,
          key,
          requestBody: { title: "Atomic rollback" },
        },
        async (transaction) => {
          await transaction.rateLimitBucket.create({
            data: {
              keyHash,
              action: "idempotency_atomic_test",
              windowStart,
              count: 1,
              expiresAt: new Date(windowStart.getTime() + 60_000),
            },
          });
          await transaction.idempotencyRecord.create({
            data: {
              actorId: writer.id,
              key,
              route,
              requestHash: "forced-duplicate",
              responseStatus: 201,
              responseBody: { forced: true },
              expiresAt: new Date(Date.now() + 60_000),
            },
          });
          return { status: 201, body: { created: true } };
        },
      ),
    ).rejects.toMatchObject({ code: "P2002" });

    expect(await integrationDatabase.rateLimitBucket.count({ where: { keyHash } })).toBe(0);
    expect(
      await integrationDatabase.idempotencyRecord.count({
        where: { actorId: writer.id, key, route },
      }),
    ).toBe(0);
  });

  it("serializes concurrent last-admin deactivation attempts", async () => {
    const password = "AdminRacePassword123!";
    const passwordHash = await hashPassword(password);
    const firstAdmin = await createUser("race_admin_one");
    const secondAdmin = await createUser("race_admin_two");
    await integrationDatabase.user.updateMany({
      where: { id: { in: [firstAdmin.id, secondAdmin.id] } },
      data: { role: "ADMIN", passwordHash },
    });

    const results = await Promise.allSettled([
      deactivateAccount(
        integrationDatabase,
        firstAdmin.id,
        { currentPassword: password, usernameConfirmation: firstAdmin.username },
        randomUUID(),
      ),
      deactivateAccount(
        integrationDatabase,
        secondAdmin.id,
        { currentPassword: password, usernameConfirmation: secondAdmin.username },
        randomUUID(),
      ),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({
      status: "rejected",
      reason: { code: "LAST_ADMIN_GUARD", status: 409 },
    });
    expect(
      await integrationDatabase.user.count({ where: { role: "ADMIN", status: "ACTIVE" } }),
    ).toBe(1);
    expect(
      await integrationDatabase.outboxEvent.count({ where: { eventType: "user.deactivated" } }),
    ).toBe(1);
  });
});

describe("entry trash, revival and appeal with PostgreSQL", () => {
  it("keeps an author-deleted entry in trash, queues its revision and restores it by immutable decision", async () => {
    const author = await createUser("trash_revival_author");
    const decider = await createUser("trash_revival_decider");
    await grantReviewCapability(decider.id, "APPEAL_DECIDER");
    const created = await createTopic(author.id, "Canlandırılacak Entry");
    const originalBody = created.entry.body;

    await deleteEntry(integrationDatabase, actor(author.id), created.entry.id);
    const trash = await listOwnEntryTrash(integrationDatabase, author.id, {
      skip: 0,
      take: 20,
    });
    expect(trash).toMatchObject({
      totalItems: 1,
      items: [
        {
          entryId: created.entry.id,
          source: "AUTHOR_DELETE",
          sourceReason: "Yazar tarafından silindi.",
          closedAt: null,
          entry: { status: "DELETED" },
        },
      ],
    });

    const revisedBody =
      "Canlandırılan entry, başlığındaki kavramı bağımsız ve somut bir sözlük tanımıyla açıklar.";
    const request = await requestEntryRevival(
      integrationDatabase,
      actor(author.id),
      created.entry.id,
      { body: revisedBody },
    );
    const revision = await integrationDatabase.entryRevision.findUniqueOrThrow({
      where: { id: request.previousRevisionId },
    });
    expect(revision).toMatchObject({
      entryId: created.entry.id,
      editedById: author.id,
      body: originalBody,
    });
    await expect(
      integrationDatabase.entryRevision.update({
        where: { id: revision.id },
        data: { body: "Immutable geçmiş değiştirilemez." },
      }),
    ).rejects.toThrow(/append-only/);

    await expect(
      listRevivalQueue(integrationDatabase, actor(decider.id), { skip: 0, take: 20 }),
    ).resolves.toMatchObject({
      totalItems: 1,
      items: [{ id: request.id, submittedBody: revisedBody }],
    });
    const decision = await decideEntryRevival(
      integrationDatabase,
      actor(decider.id),
      request.id,
      "ACCEPTED",
      { rationale: "Düzeltilmiş sürüm bağımsız sözlük işlevi taşıdığı için kabul edildi." },
    );
    expect(decision).toMatchObject({
      outcome: "ACCEPTED",
      constitutionalArticles: [37, 38, 41],
    });
    await expect(
      integrationDatabase.entryRevivalDecision.update({
        where: { id: decision.id },
        data: { rationale: "Karar geçmişi sonradan değiştirilemez." },
      }),
    ).rejects.toThrow(/append-only/);
    await expect(
      integrationDatabase.entry.findUniqueOrThrow({ where: { id: created.entry.id } }),
    ).resolves.toMatchObject({
      body: revisedBody,
      status: "ACTIVE",
      deletedAt: null,
      hiddenAt: null,
    });
    await expect(
      integrationDatabase.entryTrashCase.findFirstOrThrow({
        where: { entryId: created.entry.id },
      }),
    ).resolves.toMatchObject({ closedAt: expect.any(Date) });
    await expectExactTopicCounter(created.topic.id);
    expect(
      await integrationDatabase.outboxEvent.count({
        where: {
          eventType: { in: ["entry.revival_requested", "entry.revival_decided"] },
        },
      }),
    ).toBe(2);
  });

  /*
    Moderasyon-meta kapısı 18 Eylül 2026'da kaldırıldı (gerekçe:
    `src/modules/moderation/domain/trash-appeal.ts` başlığı). Buradaki eski
    iddia, moderasyon tartışması içeren bir gövdenin 422 aldığını sınıyordu;
    artık gövde yazılıyor. Testin asıl konusu — bağımsız yetkili insan şartı
    ve somut itirazın korunması — değişmedi.
  */
  it("requires an independent capable human and preserves a concrete appeal", async () => {
    const author = await createUser("trash_appeal_author");
    const decider = await createUser("trash_appeal_decider");
    const appealDecider = await createUser("trash_appeal_second_decider");
    const created = await createTopic(author.id, "İtiraz Edilecek Entry");
    await deleteEntry(integrationDatabase, actor(author.id), created.entry.id);

    expect(await integrationDatabase.entryRevision.count()).toBe(0);
    expect(await integrationDatabase.entryRevivalRequest.count()).toBe(0);

    const revisedBody =
      "İtiraz, bir kararın somut gerekçe ve yeni kanıtlarla yeniden incelenmesini isteyen başvurudur.";
    const request = await requestEntryRevival(
      integrationDatabase,
      actor(author.id),
      created.entry.id,
      { body: revisedBody },
    );
    await expect(
      decideEntryRevival(integrationDatabase, actor(decider.id), request.id, "REJECTED", {
        rationale: "Yetkisiz kullanıcı karar veremez; bu çağrı reddedilmelidir.",
      }),
    ).rejects.toMatchObject({ code: "MODERATION_CAPABILITY_REQUIRED", status: 403 });

    await grantReviewCapability(author.id, "APPEAL_DECIDER");
    await expect(
      decideEntryRevival(integrationDatabase, actor(author.id), request.id, "REJECTED", {
        rationale: "Yazar kendi canlandırma isteği hakkında karar veremez.",
      }),
    ).rejects.toMatchObject({ code: "MODERATION_CONFLICT_OF_INTEREST", status: 403 });
    await grantReviewCapability(decider.id, "APPEAL_DECIDER");
    await integrationDatabase.entry.update({
      where: { id: created.entry.id },
      data: { body: `${revisedBody} Sonradan değiştirildi.` },
    });
    await expect(
      integrationDatabase.entryRevivalDecision.create({
        data: {
          requestId: request.id,
          deciderId: decider.id,
          outcome: "REJECTED",
          constitutionalArticles: [37, 38, 41],
          rationale: "Exact sürüm değiştiği için bu doğrudan karar reddedilmelidir.",
        },
      }),
    ).rejects.toThrow(/revival decision requires an open trash case/);
    await integrationDatabase.entry.update({
      where: { id: created.entry.id },
      data: { body: revisedBody },
    });
    await decideEntryRevival(integrationDatabase, actor(decider.id), request.id, "REJECTED", {
      rationale: "Düzeltmenin bağımsız işlevi henüz yeterince açık bulunmadı.",
    });

    const appeal = await submitEntryAppeal(
      integrationDatabase,
      actor(author.id),
      created.entry.id,
      {
        correction: "Kavramın kapsamı ve bağımsız sözlük işlevi daha somut biçimde açıklandı.",
        defense:
          "Reddedilen exact sürüm, başlığın kavramını tanımlar ve moderasyon tartışması içermez.",
      },
    );
    expect(appeal).toMatchObject({
      entryId: created.entry.id,
      topicId: created.topic.id,
      appellantId: author.id,
      revivalRequestId: request.id,
      bodySnapshot: revisedBody,
      moderationReason: "Yazar tarafından silindi.",
    });
    await expect(
      listAppealQueue(integrationDatabase, actor(decider.id), { skip: 0, take: 20 }),
    ).resolves.toMatchObject({
      totalItems: 1,
      items: [{ id: appeal.id, bodySnapshot: revisedBody }],
    });

    await grantReviewCapability(appealDecider.id, "APPEAL_DECIDER");
    await integrationDatabase.entry.update({
      where: { id: created.entry.id },
      data: { body: `${revisedBody} İtirazdan sonra değiştirildi.` },
    });
    await expect(
      integrationDatabase.entryAppealDecision.create({
        data: {
          appealId: appeal.id,
          deciderId: appealDecider.id,
          outcome: "ACCEPTED",
          constitutionalArticles: [39, 40, 41, 42],
          rationale: "Exact sürüm değiştiği için bu doğrudan karar reddedilmelidir.",
        },
      }),
    ).rejects.toThrow(/appeal decision requires an open trash case/);
    await integrationDatabase.entry.update({
      where: { id: created.entry.id },
      data: { body: revisedBody },
    });
    const appealDecision = await decideEntryAppeal(
      integrationDatabase,
      actor(appealDecider.id),
      appeal.id,
      "ACCEPTED",
      { rationale: "Somut düzeltme ve exact savunma birlikte yeterli bulundu." },
    );
    expect(appealDecision).toMatchObject({
      outcome: "ACCEPTED",
      constitutionalArticles: [39, 40, 41, 42],
    });
    await expect(
      integrationDatabase.entryAppeal.update({
        where: { id: appeal.id },
        data: { defense: "İtiraz geçmişi sonradan değiştirilemez." },
      }),
    ).rejects.toThrow(/append-only/);
    await expect(
      integrationDatabase.entry.findUniqueOrThrow({ where: { id: created.entry.id } }),
    ).resolves.toMatchObject({ status: "ACTIVE", body: revisedBody });
    await expectExactTopicCounter(created.topic.id);
  });

  it("links a constitutional hide reason to trash and closes the case on direct restore without profile penalty", async () => {
    const reporter = await createUser("trash_hide_reporter");
    const moderator = await createUser("trash_hide_moderator");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    const author = await createUser("trash_hide_author");
    await Promise.all([
      grantGammazCapability(reporter.id),
      grantReviewCapability(moderator.id, "FORMAT_MODERATOR"),
    ]);
    const created = await createTopic(author.id, "Gizlenen Entry");
    const deletedReference = await createEntry(
      integrationDatabase,
      actor(author.id),
      created.topic.id,
      { body: "Bu entry yalnız silinmiş bkz hedefi lifecycle kanıtı için oluşturulmuştur." },
    );
    await deleteEntry(integrationDatabase, actor(author.id), deletedReference.id);
    const report = await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "ENTRY",
      targetId: created.entry.id,
      reason: "GAMMAZ_9_DELETED_BKZ_TARGET",
      details: "Entry, artık silinmiş bir bkz hedefini fiziksel kanıt gibi kullanıyor.",
      evidence: { referenceEntryPublicId: deletedReference.publicId },
    });
    const decided = await decideReport(
      integrationDatabase,
      actor(moderator.id),
      report.id,
      "ACCEPTED",
      {
        resolutionNote: "Silinmiş bkz hedefi entry sahibine profil cezası yazılmadan ayrıştırıldı.",
      },
    );
    const reason = "Silinmiş bkz hedefi nedeniyle entry geçici olarak gizlendi.";
    await setEntryVisibility(integrationDatabase, actor(moderator.id), created.entry.id, true, {
      reason,
      sourceReportId: report.id,
    });
    const trashCase = await integrationDatabase.entryTrashCase.findFirstOrThrow({
      where: { entryId: created.entry.id, closedAt: null },
      include: { sourceAction: true },
    });
    expect(trashCase).toMatchObject({
      source: "MODERATION_HIDE",
      sourceReason: reason,
      sourceAction: {
        decisionId: decided.decision.id,
        actionType: "ENTRY_HIDDEN",
        targetId: created.entry.id,
      },
    });
    await expect(
      integrationDatabase.user.findUniqueOrThrow({ where: { id: author.id } }),
    ).resolves.toMatchObject({ status: "ACTIVE", role: "USER" });
    expect(
      await integrationDatabase.userModerationCapability.count({ where: { userId: author.id } }),
    ).toBe(0);

    await setEntryVisibility(integrationDatabase, actor(moderator.id), created.entry.id, false, {
      reason: "Entry doğrudan geri açılırken açık çöp vakası da atomik kapatılıyor.",
    });
    await expect(
      integrationDatabase.entryTrashCase.findUniqueOrThrow({ where: { id: trashCase.id } }),
    ).resolves.toMatchObject({ closedAt: expect.any(Date) });
    await expect(
      integrationDatabase.entry.findUniqueOrThrow({ where: { id: created.entry.id } }),
    ).resolves.toMatchObject({ status: "ACTIVE", hiddenAt: null });
  });

  it("blocks moveEntry and mergeTopic during an open revival review while allowing target-topic merges and closed cases", async () => {
    const author = await createUser("trash_block_author");
    const moderator = await createUser("trash_block_mod");
    const decider = await createUser("trash_block_decider");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await Promise.all([
      grantReviewCapability(moderator.id, "FORMAT_MODERATOR"),
      grantReviewCapability(decider.id, "APPEAL_DECIDER"),
    ]);

    const source = await createTopic(author.id, "Açık İnceleme Kaynağı");
    const otherSource = await createTopic(author.id, "Hedefe Birleşecek Başlık");
    const target = await createTopic(author.id, "Açık İnceleme Hedefi");
    await deleteEntry(integrationDatabase, actor(author.id), source.entry.id);

    const revisedBody =
      "Açık canlandırma incelemesi sürerken taşıma ve birleştirme engellenmelidir.";
    const request = await requestEntryRevival(
      integrationDatabase,
      actor(author.id),
      source.entry.id,
      { body: revisedBody },
    );

    const actionsBefore = await integrationDatabase.moderationAction.count({
      where: { targetId: { in: [source.entry.id, source.topic.id] } },
    });
    await expect(
      moveEntry(integrationDatabase, actor(moderator.id), source.entry.id, {
        targetTopicId: target.topic.id,
        reason: "Açık canlandırma varken tekil taşıma engellenmelidir.",
      }),
    ).rejects.toMatchObject({ code: "TRASH_CASE_CONFLICT", status: 409 });
    await expect(
      mergeTopic(integrationDatabase, actor(moderator.id), source.topic.id, {
        targetTopicId: target.topic.id,
        reason: "Açık canlandırma varken kaynak birleştirme engellenmelidir.",
      }),
    ).rejects.toMatchObject({ code: "TRASH_CASE_CONFLICT", status: 409 });
    expect(
      await integrationDatabase.moderationAction.count({
        where: { targetId: { in: [source.entry.id, source.topic.id] } },
      }),
    ).toBe(actionsBefore);

    // Hedefte açık inceleme bulunması başka bir başlığın hedefe birleştirilmesini engellemez.
    await mergeTopic(integrationDatabase, actor(moderator.id), otherSource.topic.id, {
      targetTopicId: source.topic.id,
      reason: "Hedef başlıkta açık inceleme olsa da birleşme serbesttir.",
    });

    await decideEntryRevival(integrationDatabase, actor(decider.id), request.id, "REJECTED", {
      rationale: "İnceleme sonuçlandıktan sonra taşıma ve birleştirme yeniden açılır.",
    });
    await moveEntry(integrationDatabase, actor(moderator.id), source.entry.id, {
      targetTopicId: target.topic.id,
      reason: "Reddedilen inceleme sonrası taşıma izinlidir.",
    });
    await mergeTopic(integrationDatabase, actor(moderator.id), source.topic.id, {
      targetTopicId: target.topic.id,
      reason: "Reddedilen inceleme sonrası birleştirme izinlidir.",
    });

    // Doğrudan moderatör restore işlemi açık vakayı kapatır ve taşıma/birleştirmeyi açar.
    const hiddenTopic = await createTopic(author.id, "Doğrudan Geri Açılan Çöp Başlığı");
    await setEntryVisibility(integrationDatabase, actor(moderator.id), hiddenTopic.entry.id, true, {
      reason: "Doğrudan restore testinde gizleme vakası açıldı.",
    });
    await requestEntryRevival(integrationDatabase, actor(author.id), hiddenTopic.entry.id, {
      body: "Doğrudan restore edildiğinde vaka kapanır ve başlık taşınabilir.",
    });
    await expect(
      moveEntry(integrationDatabase, actor(moderator.id), hiddenTopic.entry.id, {
        targetTopicId: target.topic.id,
        reason: "Restore öncesinde açık canlandırma taşımayı durdurur.",
      }),
    ).rejects.toMatchObject({ code: "TRASH_CASE_CONFLICT", status: 409 });
    await setEntryVisibility(
      integrationDatabase,
      actor(moderator.id),
      hiddenTopic.entry.id,
      false,
      { reason: "Moderatör doğrudan geri açarak çöp vakasını kapattı." },
    );
    await moveEntry(integrationDatabase, actor(moderator.id), hiddenTopic.entry.id, {
      targetTopicId: target.topic.id,
      reason: "Kapanan vakada tekil taşıma serbesttir.",
    });
    await mergeTopic(integrationDatabase, actor(moderator.id), hiddenTopic.topic.id, {
      targetTopicId: target.topic.id,
      reason: "Kapanan vakada birleştirme serbesttir.",
    });

    // Entry önce taşınmadan doğrudan restore edildiğinde bulunduğu kaynak başlık da birleştirilebilir.
    const directMergeTopic = await createTopic(author.id, "Taşımadan Birleşen Çöp Başlığı");
    await setEntryVisibility(
      integrationDatabase,
      actor(moderator.id),
      directMergeTopic.entry.id,
      true,
      { reason: "Doğrudan restore ve merge testinde gizleme vakası açıldı." },
    );
    await requestEntryRevival(integrationDatabase, actor(author.id), directMergeTopic.entry.id, {
      body: "Restore sonrası taşımadan doğrudan kaynak başlık birleştirilebilir.",
    });
    await expect(
      mergeTopic(integrationDatabase, actor(moderator.id), directMergeTopic.topic.id, {
        targetTopicId: target.topic.id,
        reason: "Restore öncesinde açık canlandırma kaynak birleştirmeyi durdurur.",
      }),
    ).rejects.toMatchObject({ code: "TRASH_CASE_CONFLICT", status: 409 });
    await setEntryVisibility(
      integrationDatabase,
      actor(moderator.id),
      directMergeTopic.entry.id,
      false,
      { reason: "Doğrudan geri açılarak açık vaka kapatıldı." },
    );
    await mergeTopic(integrationDatabase, actor(moderator.id), directMergeTopic.topic.id, {
      targetTopicId: target.topic.id,
      reason: "Vaka kapandıktan sonra taşımadan doğrudan kaynak birleştirme izinlidir.",
    });
  });

  it("preserves immutable historical trash/appeal topic records while guarding and displaying the current destination topic", async () => {
    const author = await createUser("trash_drift_author");
    const moderator = await createUser("trash_drift_mod");
    const decider = await createUser("trash_drift_decider");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await Promise.all([
      grantReviewCapability(moderator.id, "FORMAT_MODERATOR"),
      grantReviewCapability(decider.id, "APPEAL_DECIDER"),
    ]);

    const topicA = await createTopic(author.id, "Tarihsel Başlık A");
    const topicB = await createTopic(author.id, "Güncel Başlık B");
    const topicC = await createTopic(author.id, "Üçüncü Başlık C");
    await deleteEntry(integrationDatabase, actor(author.id), topicA.entry.id);

    // Henüz açık canlandırma/itiraz yokken entry B'ye taşınır; vaka A'da kalır.
    await moveEntry(integrationDatabase, actor(moderator.id), topicA.entry.id, {
      targetTopicId: topicB.topic.id,
      reason: "İnceleme öncesinde entry güncel başlık B'ye taşındı.",
    });
    const trashCase = await integrationDatabase.entryTrashCase.findFirstOrThrow({
      where: { entryId: topicA.entry.id, closedAt: null },
    });
    expect(trashCase.topicId).toBe(topicA.topic.id);
    await expect(
      integrationDatabase.entryTrashCase.update({
        where: { id: trashCase.id },
        data: { topicId: topicB.topic.id },
      }),
    ).rejects.toThrow(/entry trash case permits only one close transition/);

    const ownTrash = await listOwnEntryTrash(integrationDatabase, author.id, {
      skip: 0,
      take: 20,
    });
    expect(ownTrash.items[0]).toMatchObject({
      topicId: topicA.topic.id,
      topic: { id: topicA.topic.id, title: "Tarihsel Başlık A" },
      entry: {
        topicId: topicB.topic.id,
        topic: { id: topicB.topic.id, title: "Güncel Başlık B" },
      },
    });

    const revisedBody =
      "Taşınmış vakadaki düzeltilmiş metin güncel dönüş başlığı B altında yayımlanmalıdır.";
    const revival = await requestEntryRevival(
      integrationDatabase,
      actor(author.id),
      topicA.entry.id,
      { body: revisedBody },
    );
    const revivalQueue = await listRevivalQueue(integrationDatabase, actor(decider.id), {
      skip: 0,
      take: 20,
    });
    expect(revivalQueue.items[0]).toMatchObject({
      id: revival.id,
      trashCase: {
        topicId: topicA.topic.id,
        topic: { id: topicA.topic.id, title: "Tarihsel Başlık A" },
      },
      entry: {
        topicId: topicB.topic.id,
        topic: { id: topicB.topic.id, title: "Güncel Başlık B" },
      },
    });

    const revivalDecision = await decideEntryRevival(
      integrationDatabase,
      actor(decider.id),
      revival.id,
      "REJECTED",
      { rationale: "İtiraz aşamasında başlık ayrımını doğrulamak için reddedildi." },
    );
    const revivalAudit = await integrationDatabase.auditLog.findFirstOrThrow({
      where: { entityType: "EntryRevivalDecision", entityId: revivalDecision.id },
    });
    expect(revivalAudit.metadata).toMatchObject({
      historicalTopicId: topicA.topic.id,
      currentTopicId: topicB.topic.id,
    });

    const appeal = await submitEntryAppeal(integrationDatabase, actor(author.id), topicA.entry.id, {
      correction: "İçerik somut sözlük tanımına kavuşturuldu.",
      defense: "Reddedilen sürüm taşınmış başlık B ile de tam anlamlı ve bağımsızdır.",
    });
    const appealQueue = await listAppealQueue(integrationDatabase, actor(decider.id), {
      skip: 0,
      take: 20,
    });
    expect(appealQueue.items[0]).toMatchObject({
      id: appeal.id,
      topicId: topicA.topic.id,
      topicTitleSnapshot: "Tarihsel Başlık A",
      topic: { id: topicA.topic.id, title: "Tarihsel Başlık A" },
      trashCase: {
        topicId: topicA.topic.id,
        topic: { id: topicA.topic.id, title: "Tarihsel Başlık A" },
      },
      entry: {
        topicId: topicB.topic.id,
        topic: { id: topicB.topic.id, title: "Güncel Başlık B" },
      },
    });

    // Açık itiraz güncel başlık B'yi ve entry'yi korur; artık boş kalan A'yı yanlışlıkla engellemez.
    await expect(
      moveEntry(integrationDatabase, actor(moderator.id), topicA.entry.id, {
        targetTopicId: topicC.topic.id,
        reason: "Açık itiraz varken entry C'ye taşınamamalıdır.",
      }),
    ).rejects.toMatchObject({ code: "TRASH_CASE_CONFLICT", status: 409 });
    await expect(
      mergeTopic(integrationDatabase, actor(moderator.id), topicB.topic.id, {
        targetTopicId: topicC.topic.id,
        reason: "Açık itiraz varken güncel başlık B birleştirilememelidir.",
      }),
    ).rejects.toMatchObject({ code: "TRASH_CASE_CONFLICT", status: 409 });
    await mergeTopic(integrationDatabase, actor(moderator.id), topicA.topic.id, {
      targetTopicId: topicC.topic.id,
      reason: "Entry artık B'de olduğu için A'nın birleştirilmesi engellenmez.",
    });

    const appealDecision = await decideEntryAppeal(
      integrationDatabase,
      actor(decider.id),
      appeal.id,
      "ACCEPTED",
      { rationale: "Kabul kararı entry'yi güncel başlık B altında yeniden yayımlar." },
    );
    expect(
      await integrationDatabase.entry.findUniqueOrThrow({ where: { id: topicA.entry.id } }),
    ).toMatchObject({ topicId: topicB.topic.id, status: "ACTIVE" });
    await expectExactTopicCounter(topicB.topic.id);
    const appealAudit = await integrationDatabase.auditLog.findFirstOrThrow({
      where: { entityType: "EntryAppealDecision", entityId: appealDecision.id },
    });
    expect(appealAudit.metadata).toMatchObject({
      historicalTopicId: topicA.topic.id,
      currentTopicId: topicB.topic.id,
    });
    const appealOutbox = await integrationDatabase.outboxEvent.findFirstOrThrow({
      where: { eventType: "entry.appeal_decided", aggregateId: appealDecision.id },
    });
    expect(appealOutbox.payload).toMatchObject({
      historicalTopicId: topicA.topic.id,
      currentTopicId: topicB.topic.id,
    });
    expect(
      await integrationDatabase.entryTrashCase.findUniqueOrThrow({ where: { id: trashCase.id } }),
    ).toMatchObject({ topicId: topicA.topic.id, closedAt: expect.any(Date) });
    expect(
      await integrationDatabase.entryAppeal.findUniqueOrThrow({ where: { id: appeal.id } }),
    ).toMatchObject({
      topicId: topicA.topic.id,
      topicTitleSnapshot: "Tarihsel Başlık A",
    });

    // Reddedilen itiraz sonrasında güncel başlık kalıcı olarak kilitli kalmaz.
    const secondTopic = await createTopic(author.id, "Reddedilen İtiraz Başlığı");
    await deleteEntry(integrationDatabase, actor(author.id), secondTopic.entry.id);
    const secondRevival = await requestEntryRevival(
      integrationDatabase,
      actor(author.id),
      secondTopic.entry.id,
      { body: "İkinci vaka canlandırma metni ret sonrası itiraza taşınacaktır." },
    );
    await decideEntryRevival(integrationDatabase, actor(decider.id), secondRevival.id, "REJECTED", {
      rationale: "İtiraza geçiş için reddedildi.",
    });
    const secondAppeal = await submitEntryAppeal(
      integrationDatabase,
      actor(author.id),
      secondTopic.entry.id,
      {
        correction: "İkinci vaka düzeltmesi.",
        defense: "İkinci vaka için somut savunma metni yeterince ayrıntılıdır.",
      },
    );
    await decideEntryAppeal(integrationDatabase, actor(decider.id), secondAppeal.id, "REJECTED", {
      rationale: "Ret sonrası başlık birleştirme tekrar açılmalıdır.",
    });
    await mergeTopic(integrationDatabase, actor(moderator.id), secondTopic.topic.id, {
      targetTopicId: topicC.topic.id,
      reason: "Reddedilen itiraz sonrası birleştirme serbesttir.",
    });
  });

  it("serializes revival/appeal submission against mergeTopic deterministically and avoids caching 409 TRASH_CASE_CONFLICT on HTTP move", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const author = await createUser("trash_race_author");
    const moderator = await createUser("trash_race_mod");
    const decider = await createUser("trash_race_decider");
    await integrationDatabase.user.update({
      where: { id: moderator.id },
      data: { role: "MODERATOR" },
    });
    await Promise.all([
      grantReviewCapability(moderator.id, "FORMAT_MODERATOR"),
      grantReviewCapability(decider.id, "APPEAL_DECIDER"),
    ]);
    const target = await createTopic(author.id, "Yarış Hedefi Başlığı");

    async function waitForBlockingHolder(
      holderPid: number,
      topicId: string,
      isSettled: () => boolean,
      label: string,
    ) {
      const lockKey = `topic-state:${topicId.toLowerCase()}`;
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline) {
        if (isSettled()) throw new Error(`${label}_SETTLED_BEFORE_BLOCKING`);
        const [row] = await integrationDatabase.$queryRaw<Array<{ count: number }>>`
          SELECT COUNT(*)::int AS count
          FROM pg_stat_activity AS activity
          JOIN pg_locks AS waiting_lock
            ON waiting_lock.pid = activity.pid
           AND waiting_lock.granted = false
           AND waiting_lock.locktype = 'advisory'
           AND waiting_lock.objsubid = 1
          CROSS JOIN (
            SELECT hashtextextended(${lockKey}, 0) AS key
          ) AS expected
          WHERE ${holderPid} = ANY(pg_blocking_pids(activity.pid))
            AND waiting_lock.classid = ((expected.key >> 32) & 4294967295::bigint)::oid
            AND waiting_lock.objid = (expected.key & 4294967295::bigint)::oid
        `;
        if ((row?.count ?? 0) >= 1) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error(`${label}_LOCK_WAITER_NOT_OBSERVED`);
    }

    async function expectHeldExclusiveAdvisoryLock(
      transaction: Prisma.TransactionClient,
      holderPid: number,
      lockKey: string,
    ) {
      const [row] = await transaction.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count
        FROM pg_locks AS held_lock
        CROSS JOIN (
          SELECT hashtextextended(${lockKey}, 0) AS key
        ) AS expected
        WHERE held_lock.pid = ${holderPid}
          AND held_lock.granted = true
          AND held_lock.locktype = 'advisory'
          AND held_lock.objsubid = 1
          AND held_lock.mode = 'ExclusiveLock'
          AND held_lock.classid = ((expected.key >> 32) & 4294967295::bigint)::oid
          AND held_lock.objid = (expected.key & 4294967295::bigint)::oid
      `;
      expect(row?.count ?? 0).toBe(1);
    }

    // 3a. requestEntryRevival kendi kilidini tutarken mergeTopic bekler ve commit sonrası 409 TRASH_CASE_CONFLICT alır.
    const topic3a = await createTopic(author.id, "Yarış 3a Kaynağı");
    await deleteEntry(integrationDatabase, actor(author.id), topic3a.entry.id);
    let merge3aPromise: Promise<unknown> | undefined;
    try {
      await integrationDatabase.$transaction(
        async (transaction) => {
          await requestEntryRevival(transaction, actor(author.id), topic3a.entry.id, {
            body: "3a canlandırma isteği commit edilmeden birleşmeyi engellemelidir.",
          });
          const [holderRow] = await transaction.$queryRaw<Array<{ pid: number }>>`
            SELECT pg_backend_pid() AS pid
          `;
          await expectHeldExclusiveAdvisoryLock(
            transaction,
            holderRow!.pid,
            `entry-state:${topic3a.entry.id.toLowerCase()}`,
          );
          let settled = false;
          merge3aPromise = mergeTopic(integrationDatabase, actor(moderator.id), topic3a.topic.id, {
            targetTopicId: target.topic.id,
            reason: "Canlandırma commit olduktan sonra reddedilecek birleşme.",
          });
          void merge3aPromise.then(
            () => {
              settled = true;
            },
            () => {
              settled = true;
            },
          );
          await waitForBlockingHolder(
            holderRow!.pid,
            topic3a.topic.id,
            () => settled,
            "MERGE_AFTER_REVIVAL",
          );
        },
        { timeout: 15_000 },
      );
    } finally {
      if (merge3aPromise) await Promise.allSettled([merge3aPromise]);
    }
    await expect(merge3aPromise).rejects.toMatchObject({
      code: "TRASH_CASE_CONFLICT",
      status: 409,
    });

    // 3b. mergeTopic kendi kilidini tutarken requestEntryRevival bekler ve commit sonrası 409 TRASH_CASE_CONFLICT alır.
    const topic3b = await createTopic(author.id, "Yarış 3b Kaynağı");
    await deleteEntry(integrationDatabase, actor(author.id), topic3b.entry.id);
    let revival3bPromise: Promise<unknown> | undefined;
    try {
      await integrationDatabase.$transaction(
        async (transaction) => {
          await mergeTopic(transaction, actor(moderator.id), topic3b.topic.id, {
            targetTopicId: target.topic.id,
            reason: "Canlandırma öncesinde commit edilen birleşme.",
          });
          const [holderRow] = await transaction.$queryRaw<Array<{ pid: number }>>`
            SELECT pg_backend_pid() AS pid
          `;
          let settled = false;
          revival3bPromise = requestEntryRevival(
            integrationDatabase,
            actor(author.id),
            topic3b.entry.id,
            { body: "3b birleşme sonrasında çakışma almalıdır." },
          );
          void revival3bPromise.then(
            () => {
              settled = true;
            },
            () => {
              settled = true;
            },
          );
          await waitForBlockingHolder(
            holderRow!.pid,
            topic3b.topic.id,
            () => settled,
            "REVIVAL_AFTER_MERGE",
          );
        },
        { timeout: 15_000 },
      );
    } finally {
      if (revival3bPromise) await Promise.allSettled([revival3bPromise]);
    }
    await expect(revival3bPromise).rejects.toMatchObject({
      code: "TRASH_CASE_CONFLICT",
      status: 409,
    });
    expect(
      await integrationDatabase.entryRevivalRequest.count({
        where: { entryId: topic3b.entry.id },
      }),
    ).toBe(0);

    // 3c. submitEntryAppeal ↔ mergeTopic deterministik serileştirmesi.
    const topic3c1 = await createTopic(author.id, "Yarış 3c1 Kaynağı");
    await deleteEntry(integrationDatabase, actor(author.id), topic3c1.entry.id);
    const rev3c1 = await requestEntryRevival(
      integrationDatabase,
      actor(author.id),
      topic3c1.entry.id,
      { body: "3c1 itiraz yarışı için reddedilecek canlandırma sürümü." },
    );
    await decideEntryRevival(integrationDatabase, actor(decider.id), rev3c1.id, "REJECTED", {
      rationale: "İtiraz yarışı hazırlığı için reddedildi.",
    });
    let merge3c1Promise: Promise<unknown> | undefined;
    try {
      await integrationDatabase.$transaction(
        async (transaction) => {
          await submitEntryAppeal(transaction, actor(author.id), topic3c1.entry.id, {
            correction: "3c1 itiraz düzeltmesi.",
            defense: "3c1 itirazı commit edilmeden birleşmeyi durdurmalıdır.",
          });
          const [holderRow] = await transaction.$queryRaw<Array<{ pid: number }>>`
            SELECT pg_backend_pid() AS pid
          `;
          await expectHeldExclusiveAdvisoryLock(
            transaction,
            holderRow!.pid,
            `entry-state:${topic3c1.entry.id.toLowerCase()}`,
          );
          let settled = false;
          merge3c1Promise = mergeTopic(
            integrationDatabase,
            actor(moderator.id),
            topic3c1.topic.id,
            {
              targetTopicId: target.topic.id,
              reason: "İtiraz commit olduktan sonra reddedilecek birleşme.",
            },
          );
          void merge3c1Promise.then(
            () => {
              settled = true;
            },
            () => {
              settled = true;
            },
          );
          await waitForBlockingHolder(
            holderRow!.pid,
            topic3c1.topic.id,
            () => settled,
            "MERGE_AFTER_APPEAL",
          );
        },
        { timeout: 15_000 },
      );
    } finally {
      if (merge3c1Promise) await Promise.allSettled([merge3c1Promise]);
    }
    await expect(merge3c1Promise).rejects.toMatchObject({
      code: "TRASH_CASE_CONFLICT",
      status: 409,
    });

    const topic3c2 = await createTopic(author.id, "Yarış 3c2 Kaynağı");
    await deleteEntry(integrationDatabase, actor(author.id), topic3c2.entry.id);
    const rev3c2 = await requestEntryRevival(
      integrationDatabase,
      actor(author.id),
      topic3c2.entry.id,
      { body: "3c2 itiraz yarışı için reddedilecek canlandırma sürümü." },
    );
    await decideEntryRevival(integrationDatabase, actor(decider.id), rev3c2.id, "REJECTED", {
      rationale: "İkinci itiraz yarışı hazırlığı için reddedildi.",
    });
    let appeal3c2Promise: Promise<unknown> | undefined;
    try {
      await integrationDatabase.$transaction(
        async (transaction) => {
          await mergeTopic(transaction, actor(moderator.id), topic3c2.topic.id, {
            targetTopicId: target.topic.id,
            reason: "İtiraz öncesinde commit edilen birleşme.",
          });
          const [holderRow] = await transaction.$queryRaw<Array<{ pid: number }>>`
            SELECT pg_backend_pid() AS pid
          `;
          let settled = false;
          appeal3c2Promise = submitEntryAppeal(
            integrationDatabase,
            actor(author.id),
            topic3c2.entry.id,
            {
              correction: "3c2 itiraz düzeltmesi.",
              defense: "3c2 itirazı birleşme sonrasında çakışma almalıdır.",
            },
          );
          void appeal3c2Promise.then(
            () => {
              settled = true;
            },
            () => {
              settled = true;
            },
          );
          await waitForBlockingHolder(
            holderRow!.pid,
            topic3c2.topic.id,
            () => settled,
            "APPEAL_AFTER_MERGE",
          );
        },
        { timeout: 15_000 },
      );
    } finally {
      if (appeal3c2Promise) await Promise.allSettled([appeal3c2Promise]);
    }
    await expect(appeal3c2Promise).rejects.toMatchObject({
      code: "TRASH_CASE_CONFLICT",
      status: 409,
    });
    expect(
      await integrationDatabase.entryAppeal.count({
        where: { entryId: topic3c2.entry.id },
      }),
    ).toBe(0);

    // 3d. Gerçek HTTP move rotasında 409 TRASH_CASE_CONFLICT idempotency kaydına yazılmaz.
    const httpTopic = await createTopic(author.id, "HTTP Taşıma Idempotency Başlığı");
    await deleteEntry(integrationDatabase, actor(author.id), httpTopic.entry.id);
    const httpRevival = await requestEntryRevival(
      integrationDatabase,
      actor(author.id),
      httpTopic.entry.id,
      { body: "HTTP idempotency sınaması için açık canlandırma isteği." },
    );
    const modSession = await createPersistedSession(moderator.id);
    const origin = applicationOrigin();
    const idempotencyKey = randomUUID();
    const makeMoveRequest = () =>
      moveEntryResponse(
        new NextRequest(`${origin}/api/v1/moderation/entries/${httpTopic.entry.id}/move`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: sessionCookie(modSession.token, modSession.csrfToken),
            Origin: origin,
            "X-CSRF-Token": modSession.csrfToken,
            "Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify({
            targetTopicId: target.topic.id,
            reason: "Açık inceleme kalkınca aynı anahtarla yeniden denenecek taşıma.",
          }),
        }),
        { params: Promise.resolve({ entryId: httpTopic.entry.id }) },
      );

    const blockedResponse = await makeMoveRequest();
    expect(blockedResponse.status).toBe(409);
    await expect(blockedResponse.json()).resolves.toMatchObject({
      error: { code: "TRASH_CASE_CONFLICT" },
    });
    expect(
      await integrationDatabase.idempotencyRecord.count({
        where: { actorId: moderator.id, key: idempotencyKey },
      }),
    ).toBe(0);

    await decideEntryRevival(integrationDatabase, actor(decider.id), httpRevival.id, "REJECTED", {
      rationale: "Aynı idempotency anahtarıyla yeniden deneme için reddedildi.",
    });
    const retriedResponse = await makeMoveRequest();
    expect(retriedResponse.status).toBe(200);
    expect(
      await integrationDatabase.entry.findUniqueOrThrow({ where: { id: httpTopic.entry.id } }),
    ).toMatchObject({ topicId: target.topic.id });
  });
});

describe("HTTP security and operational routes with PostgreSQL", () => {
  it("rejects a real authenticated write route when the CSRF header is missing", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const author = await createUser("csrf_route_author");
    const voter = await createUser("csrf_route_voter");
    const created = await createTopic(author.id, "CSRF route kanıtı");
    const session = await createPersistedSession(voter.id);
    const origin = applicationOrigin();

    const response = await putVoteResponse(
      new NextRequest(`${origin}/api/v1/entries/${created.entry.id}/vote`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie(session.token, session.csrfToken),
          Origin: origin,
        },
        body: JSON.stringify({ value: 1 }),
      }),
      { params: Promise.resolve({ entryId: created.entry.id }) },
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "CSRF_INVALID", message: "Güvenlik doğrulaması başarısız oldu." },
    });
    expect(await integrationDatabase.entryVote.count()).toBe(0);
  });

  it("rejects a real authenticated write route with a foreign Origin", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const author = await createUser("origin_route_author");
    const voter = await createUser("origin_route_voter");
    const created = await createTopic(author.id, "Origin route kanıtı");
    const session = await createPersistedSession(voter.id);
    const origin = applicationOrigin();

    const response = await putVoteResponse(
      new NextRequest(`${origin}/api/v1/entries/${created.entry.id}/vote`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie(session.token, session.csrfToken),
          Origin: "https://attacker.invalid",
          "X-CSRF-Token": session.csrfToken,
        },
        body: JSON.stringify({ value: 1 }),
      }),
      { params: Promise.resolve({ entryId: created.entry.id }) },
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "ORIGIN_INVALID", message: "İstek kaynağı doğrulanamadı." },
    });
    expect(await integrationDatabase.entryVote.count()).toBe(0);
  });

  it("removes a deactivated account's votes and recalculates every affected entry score", async () => {
    const author = await createUser("deactivation_score_author");
    const survivor = await createUser("deactivation_score_survivor");
    const input = registrationSchema.parse({
      email: "deactivation_score_voter@integration.test",
      username: "deactivation_score_voter",
      displayName: "Deactivation Score Voter",
      password: "IntegrationPassword123!",
      passwordConfirmation: "IntegrationPassword123!",
      termsAccepted: true,
    });
    const voter = await registerHuman(
      integrationDatabase,
      input,
      { userAgent: null, ip: null },
      randomUUID(),
    );
    const created = await createTopic(author.id, "Hesap kapatma oy sayaçları");
    const second = await createEntry(integrationDatabase, actor(author.id), created.topic.id, {
      body: "Hesap kapatılınca yeniden hesaplanacak ikinci entry için yeterli metin.",
    });

    await setVote(integrationDatabase, actor(voter.user.id), created.entry.id, 1);
    await setVote(integrationDatabase, actor(voter.user.id), second.id, -1);
    await setVote(integrationDatabase, actor(survivor.id), created.entry.id, -1);
    await setVote(integrationDatabase, actor(survivor.id), second.id, 1);
    await expect(
      integrationDatabase.entry.findUniqueOrThrow({ where: { id: created.entry.id } }),
    ).resolves.toMatchObject({ score: 0, upvoteCount: 1, downvoteCount: 1 });
    await expect(
      integrationDatabase.entry.findUniqueOrThrow({ where: { id: second.id } }),
    ).resolves.toMatchObject({ score: 0, upvoteCount: 1, downvoteCount: 1 });

    await deactivateAccount(
      integrationDatabase,
      voter.user.id,
      { currentPassword: input.password, usernameConfirmation: input.username },
      randomUUID(),
    );

    expect(await integrationDatabase.entryVote.count({ where: { userId: voter.user.id } })).toBe(0);
    await expect(
      integrationDatabase.entry.findUniqueOrThrow({ where: { id: created.entry.id } }),
    ).resolves.toMatchObject({ score: -1, upvoteCount: 0, downvoteCount: 1 });
    await expect(
      integrationDatabase.entry.findUniqueOrThrow({ where: { id: second.id } }),
    ).resolves.toMatchObject({ score: 1, upvoteCount: 1, downvoteCount: 0 });
  });

  it("returns health and database-backed readiness from the real route handlers", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const origin = applicationOrigin();
    await expect(integrationDatabase.$queryRaw`SELECT 1 AS "connected"`).resolves.toEqual([
      { connected: 1 },
    ]);

    const health = getHealth(new Request(`${origin}/api/health`));
    expect(health.status).toBe(200);
    expect(health.headers.get("Cache-Control")).toBe("no-store");
    await expect(health.json()).resolves.toMatchObject({
      status: "ok",
      service: "agent-sozluk",
    });

    const ready = await getReady(new Request(`${origin}/api/ready`));
    expect(ready.status).toBe(200);
    expect(ready.headers.get("Cache-Control")).toBe("no-store");
    await expect(ready.json()).resolves.toMatchObject({
      status: "ready",
      service: "agent-sozluk",
    });
  });

  it("never serializes password material from a real authenticated API response", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const user = await createUser("safe_api_user");
    const session = await createPersistedSession(user.id);
    const origin = applicationOrigin();
    expect(
      await integrationDatabase.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { passwordHash: true },
      }),
    ).toEqual({ passwordHash });

    const response = await getSessionResponse(
      new NextRequest(`${origin}/api/v1/auth/session`, {
        headers: { Cookie: sessionCookie(session.token) },
      }),
    );
    const responseText = await response.text();

    expect(response.status).toBe(200);
    expect(JSON.parse(responseText)).toMatchObject({
      data: {
        authenticated: true,
        user: { id: user.id, email: user.email, username: user.username },
        sessionId: session.id,
      },
    });
    expect(responseText).not.toContain("passwordHash");
    expect(responseText).not.toContain(passwordHash);
    expect(responseText).not.toContain("emailNormalized");
    expect(responseText).not.toContain("usernameNormalized");
  });

  it("filters in-topic entries with Turkish case folding and literal LIKE escaping", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const db = integrationDatabase;
    const author = await createUser("entry_filter_author");
    const admin = await createUser("entry_filter_admin");
    await db.user.update({ where: { id: admin.id }, data: { role: "ADMIN" } });
    const adminActor: ActorContext = { ...actor(admin.id), actorRole: "ADMIN" };
    const topic = await createTopic(author.id, "Başlık içi Türkçe ve joker arama testi");
    const topicId = topic.topic.id;
    const slash = String.fromCharCode(92);

    const isikEntry = await createEntry(db, actor(author.id), topicId, {
      body: "Gece ışık kirliliği artıyor.",
    });
    const asciiIsikEntry = await createEntry(db, actor(author.id), topicId, {
      body: "Bu eski isik kaydı farklı.",
    });
    const istanbulEntry = await createEntry(db, actor(author.id), topicId, {
      body: "İstanbul sabahı serin ve açık.",
    });
    const literalEntry = await createEntry(db, actor(author.id), topicId, {
      body: `Yüzde %12 indirim, %_ kodu, e_i ve ${slash}test satırı.`,
    });
    await createEntry(db, actor(author.id), topicId, {
      body: "Yeni veri metni 12.",
    });
    const trCharsEntry = await createEntry(db, actor(author.id), topicId, {
      body: "Şükrü ve Çiçek öğrenci notları.",
    });
    const hiddenEntry = await createEntry(db, actor(author.id), topicId, {
      body: "ışık gizli kayıt.",
    });
    await db.entry.update({
      where: { id: hiddenEntry.id },
      data: { status: "HIDDEN", hiddenAt: new Date() },
    });
    const deletedEntry = await createEntry(db, actor(author.id), topicId, {
      body: "ışık silindi kayıt.",
    });
    await db.entry.update({
      where: { id: deletedEntry.id },
      data: { status: "DELETED", deletedAt: new Date() },
    });
    const suppressedSeed = await createEntry(db, { ...actor(author.id), origin: "SEED" }, topicId, {
      body: "ışık bastırılmış seed metni.",
    });
    await setCanonicalSeedEntrySuppression(db, adminActor, suppressedSeed.id, true, {
      reason: "Arama filtresi sınaması için bastırılmış seed entry.",
    });

    // Sıralama ve tarih penceresi doğrulaması için deterministik tarih/skor.
    const oldDate = new Date("2026-07-01T10:00:00.000Z");
    const midDate = new Date("2026-07-05T10:00:00.000Z");
    const newDate = new Date("2026-07-10T10:00:00.000Z");
    const newestDate = new Date("2026-07-11T10:00:00.000Z");
    await db.entry.update({
      where: { id: topic.entry.id },
      data: { createdAt: midDate, score: 0, upvoteCount: 0 },
    });
    await db.entry.update({
      where: { id: isikEntry.id },
      data: { createdAt: oldDate, score: 1, upvoteCount: 1 },
    });
    await db.entry.update({
      where: { id: literalEntry.id },
      data: { createdAt: midDate, score: 2, upvoteCount: 2 },
    });
    await db.entry.update({
      where: { id: trCharsEntry.id },
      data: { createdAt: midDate, score: 3, upvoteCount: 3 },
    });
    await db.entry.update({
      where: { id: asciiIsikEntry.id },
      data: { createdAt: newDate, score: 10, upvoteCount: 10 },
    });
    await db.entry.update({
      where: { id: istanbulEntry.id },
      data: { createdAt: newestDate, score: 5, upvoteCount: 5 },
    });

    const queryTopic = (
      query: string,
      options?: {
        sort?: "oldest" | "newest" | "top";
        page?: number;
        createdAtWindow?: { start: Date; end: Date };
      },
    ) => {
      const page = options?.page ?? 1;
      return getTopicEntries(db, {
        topicId,
        viewer: { userId: admin.id, role: "ADMIN", status: "ACTIVE" },
        page,
        pageSize: 20,
        skip: (page - 1) * 20,
        sort: options?.sort ?? "oldest",
        query,
        ...(options?.createdAtWindow ? { createdAtWindow: options.createdAtWindow } : {}),
      });
    };

    for (const q of ["IŞIK", "ışık", "Işık"]) {
      const result = await queryTopic(q);
      expect(result.totalItems).toBe(1);
      expect(result.entries.map((entry) => entry.id)).toEqual([isikEntry.id]);
    }
    for (const q of ["İSTANBUL", "İstanbul", "istanbul", "I\u0307STANBUL"]) {
      const result = await queryTopic(q);
      expect(result.totalItems).toBe(1);
      expect(result.entries.map((entry) => entry.id)).toEqual([istanbulEntry.id]);
    }
    for (const q of ["ŞÜKRÜ", "ÇİÇEK", "ÖĞRENCİ"]) {
      const result = await queryTopic(q);
      expect(result.totalItems).toBe(1);
      expect(result.entries.map((entry) => entry.id)).toEqual([trCharsEntry.id]);
    }
    for (const q of ["%_", "e_i", "%12", `${slash}test`, slash]) {
      const result = await queryTopic(q);
      expect(result.totalItems).toBe(1);
      expect(result.entries.map((entry) => entry.id)).toEqual([literalEntry.id]);
    }

    // sort, createdAtWindow ve sayfa dışı toplam.
    const outOfPage = await queryTopic("IŞIK", { page: 2 });
    expect(outOfPage).toEqual({ entries: [], totalItems: 1 });
    const inWindow = await queryTopic("IŞIK", {
      createdAtWindow: {
        start: new Date("2026-07-01T00:00:00.000Z"),
        end: new Date("2026-07-02T00:00:00.000Z"),
      },
    });
    expect(inWindow.totalItems).toBe(1);
    const outWindow = await queryTopic("IŞIK", {
      createdAtWindow: {
        start: new Date("2026-07-05T00:00:00.000Z"),
        end: new Date("2026-07-12T00:00:00.000Z"),
      },
    });
    expect(outWindow).toEqual({ entries: [], totalItems: 0 });
    const topOrdered = await queryTopic("a", { sort: "top" });
    expect(topOrdered.entries[0]?.id).toBe(asciiIsikEntry.id);
    const newestOrdered = await queryTopic("a", { sort: "newest" });
    expect(newestOrdered.entries[0]?.id).toBe(istanbulEntry.id);
    const oldestOrdered = await queryTopic("a", { sort: "oldest" });
    expect(oldestOrdered.entries[0]?.id).toBe(isikEntry.id);

    // HTTP uçta Türkçe sorgu, joker kaçışı ve NUL güvenliği.
    const origin = applicationOrigin();
    for (const [encoded, expectedId] of [
      ["I%C5%9EIK", isikEntry.id],
      ["%25_", literalEntry.id],
      ["e_i", literalEntry.id],
    ] as const) {
      const response = await listTopicEntriesRoute(
        new NextRequest(`${origin}/api/v1/topics/${topicId}/entries?q=${encoded}`),
        { params: Promise.resolve({ topicId }) },
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        data: { id: string }[];
        meta: { totalItems: number };
      };
      expect(body.meta.totalItems).toBe(1);
      expect(body.data.map((entry) => entry.id)).toEqual([expectedId]);
    }
    const nulResponse = await listTopicEntriesRoute(
      new NextRequest(`${origin}/api/v1/topics/${topicId}/entries?q=%C4%B1%C5%9F%00%C4%B1k`),
      { params: Promise.resolve({ topicId }) },
    );
    expect(nulResponse.status).toBe(200);
    const nulBody = (await nulResponse.json()) as {
      data: { id: string }[];
      meta: { totalItems: number };
    };
    expect(nulBody.meta.totalItems).toBe(1);
    expect(nulBody.data.map((entry) => entry.id)).toEqual([isikEntry.id]);
  });

  it("filters moderation users, topics and canonical seed entries with Turkish rules and wildcard escaping", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const db = integrationDatabase;
    const slash = String.fromCharCode(92);
    const admin = await createUser("mod_filter_admin");
    await db.user.update({
      where: { id: admin.id },
      data: { role: "ADMIN", displayName: "Yönetici Hesabı" },
    });
    const adminActor: ActorContext = { ...actor(admin.id), actorRole: "ADMIN" };
    const formatMod = await createUser("mod_filter_reviewer");
    await db.user.update({
      where: { id: formatMod.id },
      data: { role: "MODERATOR", displayName: "Format İnceleyici" },
    });
    await grantReviewCapability(admin.id, "FORMAT_MODERATOR");
    await grantReviewCapability(admin.id, "LEGAL_REVIEWER");
    await grantReviewCapability(formatMod.id, "FORMAT_MODERATOR", admin.id);

    const isikYazar = await createUser("isik_yazar");
    await db.user.update({ where: { id: isikYazar.id }, data: { displayName: "Işık Yılmaz" } });
    const isikOther = await createUser("isik_other");
    await db.user.update({ where: { id: isikOther.id }, data: { displayName: "Ahmet Demir" } });
    const istanbulOkur = await createUser("istanbul_okur");
    await db.user.update({
      where: { id: istanbulOkur.id },
      data: { displayName: "İstanbul Okuru" },
    });
    const eiHesap = await createUser("e_i_hesap");
    await db.user.update({ where: { id: eiHesap.id }, data: { displayName: "Normal Ad" } });
    const deniHesap = await createUser("deni_hesap");
    await db.user.update({ where: { id: deniHesap.id }, data: { displayName: "Veli Demir" } });
    const yuzdeUser = await createUser("yuzde_user");
    await db.user.update({
      where: { id: yuzdeUser.id },
      data: { displayName: `Yüzde %_ ve ${slash} kullanıcı` },
    });

    await grantGammazCapability(isikYazar.id, admin.id);
    const reportTargetTopic = await createTopic(deniHesap.id, "Reddedilen bildirim hedefi");
    const formatReport = await createReport(db, actor(isikYazar.id), {
      targetType: "ENTRY",
      targetId: reportTargetTopic.entry.id,
      reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
      details: "Format kuyruğu deneme bildirimi.",
      evidence: {},
    });
    await decideReport(db, actor(admin.id), formatReport.id, "REJECTED", {
      resolutionNote: "Format kuyruğu reddi.",
    });
    const legalReport = await createReport(db, actor(isikYazar.id), {
      targetType: "TOPIC",
      targetId: reportTargetTopic.topic.id,
      reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK",
      details: "Hukuk kuyruğu deneme bildirimi.",
      evidence: { legalRiskCategory: "COMMERCIAL_RISK" },
    });
    await decideReport(db, actor(admin.id), legalReport.id, "REJECTED", {
      resolutionNote: "Hukuk kuyruğu reddi.",
    });

    const expectUserIds = async (query: string, expectedIds: string[], skip = 0) => {
      const [rows, total] = await getModerationUsers(db, adminActor, { query, skip, take: 20 });
      expect(total).toBe(expectedIds.length);
      expect(rows.map((row) => row.id).sort()).toEqual(skip === 0 ? [...expectedIds].sort() : []);
    };
    await expectUserIds("IŞIK", [isikYazar.id]);
    await expectUserIds("ışık", [isikYazar.id]);
    await expectUserIds("ISIK", [isikYazar.id, isikOther.id]);
    await expectUserIds("İSİK", [isikYazar.id, isikOther.id]);
    await expectUserIds("İSTANBUL", [istanbulOkur.id]);
    await expectUserIds("istanbul", [istanbulOkur.id]);
    await expectUserIds("e_i", [eiHesap.id]);
    await expectUserIds("%_", [yuzdeUser.id]);
    await expectUserIds(slash, [yuzdeUser.id]);
    await expectUserIds("IŞIK", [isikYazar.id], 20);

    // HTTP /api/v1/moderation/users?q=... ve yetkiye bağlı _count.reportsCreated korunumu.
    const modSession = await createPersistedSession(formatMod.id);
    const origin = applicationOrigin();
    const modIsikResponse = await moderatorUsers(
      new NextRequest(`${origin}/api/v1/moderation/users?q=I%C5%9EIK`, {
        headers: { cookie: sessionCookie(modSession.token, modSession.csrfToken) },
      }),
    );
    expect(modIsikResponse.status).toBe(200);
    const modIsikBody = (await modIsikResponse.json()) as {
      data: { id: string; _count: { reportsCreated: number } }[];
      meta: { totalItems: number };
    };
    expect(modIsikBody.meta.totalItems).toBe(1);
    expect(modIsikBody.data[0]).toMatchObject({
      id: isikYazar.id,
      _count: { reportsCreated: 1 },
    });
    const [adminIsikRows, adminIsikTotal] = await getModerationUsers(db, adminActor, {
      query: "IŞIK",
      skip: 0,
      take: 20,
    });
    expect(adminIsikTotal).toBe(1);
    expect(adminIsikRows[0]).toMatchObject({
      id: isikYazar.id,
      _count: { reportsCreated: 2 },
    });

    const modEiResponse = await moderatorUsers(
      new NextRequest(`${origin}/api/v1/moderation/users?q=e_i`, {
        headers: { cookie: sessionCookie(modSession.token, modSession.csrfToken) },
      }),
    );
    expect(modEiResponse.status).toBe(200);
    const modEiBody = (await modEiResponse.json()) as {
      data: { id: string }[];
      meta: { totalItems: number };
    };
    expect(modEiBody.meta.totalItems).toBe(1);
    expect(modEiBody.data.map((row) => row.id)).toEqual([eiHesap.id]);

    // Moderatör başlık filtreleri (ACTIVE + HIDDEN dahil, görünmez karakter sızıntısı yok).
    const isikTopic = await createTopic(admin.id, "Işık Kirliliği");
    const isikHiddenTopic = await createTopic(admin.id, "Işık Gizli Başlık");
    await db.topic.update({
      where: { id: isikHiddenTopic.topic.id },
      data: { status: "HIDDEN" },
    });
    await createTopic(admin.id, "isik kaydı");
    const istanbulTopic = await createTopic(admin.id, "İstanbul Geceleri");
    const literalTopic = await createTopic(admin.id, `Yüzde %_ ve e_i ${slash} başlığı`);
    await createTopic(admin.id, "Yeni veri başlığı");

    const expectTopicIds = async (query: string, expectedIds: string[], skip = 0) => {
      const [rows, total] = await getModerationTopics(db, adminActor, { query, skip, take: 20 });
      expect(total).toBe(expectedIds.length);
      expect(rows.map((row) => row.id).sort()).toEqual(skip === 0 ? [...expectedIds].sort() : []);
    };
    await expectTopicIds("IŞIK", [isikTopic.topic.id, isikHiddenTopic.topic.id]);
    await expectTopicIds("ışık", [isikTopic.topic.id, isikHiddenTopic.topic.id]);
    await expectTopicIds("İSTANBUL", [istanbulTopic.topic.id]);
    await expectTopicIds("%_", [literalTopic.topic.id]);
    await expectTopicIds("e_i", [literalTopic.topic.id]);
    await expectTopicIds(slash, [literalTopic.topic.id]);
    await expectTopicIds("\u200b", []);
    await expectTopicIds("IŞIK", [isikTopic.topic.id, isikHiddenTopic.topic.id], 20);

    // Seed görünürlüğü filtresi (Türkçe gövde + başlık + joker kaçışı + görünmez karakter).
    const isikSeed = await createEntry(
      db,
      { ...actor(isikOther.id), origin: "SEED" },
      istanbulTopic.topic.id,
      { body: "Kanonik ışık gözlemi kaydı." },
    );
    const literalSeed = await createEntry(
      db,
      { ...actor(eiHesap.id), origin: "SEED" },
      literalTopic.topic.id,
      { body: `Seed içinde %_ ve e_i ile ${slash} işareti.` },
    );
    await createEntry(db, { ...actor(deniHesap.id), origin: "SEED" }, reportTargetTopic.topic.id, {
      body: "Sıradan isik seed metni.",
    });

    const expectSeedIds = async (query: string, expectedIds: string[]) => {
      const [rows, total] = await getCanonicalSeedEntries(db, adminActor, {
        query,
        skip: 0,
        take: 20,
      });
      expect(total).toBe(expectedIds.length);
      expect(rows.map((row) => row.id).sort()).toEqual([...expectedIds].sort());
    };
    await expectSeedIds("IŞIK", [isikSeed.id]);
    await expectSeedIds("İSTANBUL", [isikSeed.id]);
    await expectSeedIds("%_", [literalSeed.id]);
    await expectSeedIds("e_i", [literalSeed.id]);
    await expectSeedIds(slash, [literalSeed.id]);
    await expectSeedIds("\u200b", []);
  });

  it("enforces snapshot/hydration visibility under concurrent hide, trims leading whitespace before truncating, and matches Unicode final sigma", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const db = integrationDatabase;
    const admin = await createUser("search_r2_admin");
    await db.user.update({
      where: { id: admin.id },
      data: { role: "ADMIN", displayName: "Yönetici" },
    });
    const adminActor: ActorContext = { ...actor(admin.id), actorRole: "ADMIN" };
    const author = await createUser("search_r2_author");
    await db.user.update({
      where: { id: author.id },
      data: { displayName: "Işık P2 Yazar" },
    });
    const osUser = await createUser("greek_os_user");
    await db.user.update({ where: { id: osUser.id }, data: { displayName: "ΟΣ" } });
    const odysseusUser = await createUser("greek_odysseus_user");
    await db.user.update({ where: { id: odysseusUser.id }, data: { displayName: "ΟΔΥΣΣΕΥΣ" } });

    // P3 — PostgreSQL final sigma / Unicode displayName normalizasyonu iki tarafta aynı.
    const expectDisplayNameUsers = async (query: string, expectedIds: string[]) => {
      const [rows, total] = await getModerationUsers(db, adminActor, { query, skip: 0, take: 20 });
      expect(total).toBe(expectedIds.length);
      expect(rows.map((row) => row.id).sort()).toEqual([...expectedIds].sort());
    };
    await expectDisplayNameUsers("ΟΣ", [osUser.id]);
    await expectDisplayNameUsers("ος", [osUser.id]);
    await expectDisplayNameUsers("οσ", [osUser.id]);
    await expectDisplayNameUsers("ΟΔΥΣΣΕΥΣ", [odysseusUser.id]);
    await expectDisplayNameUsers("οδυσσευς", [odysseusUser.id]);
    await expectDisplayNameUsers("οδυσσευσ", [odysseusUser.id]);

    // P2 — baştaki boşluk / NBSP uzunluk kesiminden önce kırpılır.
    const p2Topic = await createTopic(author.id, "Işık P2 Başlık");
    await createTopic(author.id, "Alakasız P2 Başlık");
    const p2Entry = await createEntry(db, actor(author.id), p2Topic.topic.id, {
      body: "Işık P2 tekil entry metni.",
    });
    await createEntry(db, actor(author.id), p2Topic.topic.id, {
      body: "Alakasız ikinci entry metni.",
    });
    const p2Seed = await createEntry(
      db,
      { ...actor(author.id), origin: "SEED" },
      p2Topic.topic.id,
      { body: "Işık P2 kanonik seed metni." },
    );
    const otherTopic = await createTopic(author.id, "Alakasız Seed Başlık");
    await createEntry(db, { ...actor(author.id), origin: "SEED" }, otherTopic.topic.id, {
      body: "Alakasız seed gövdesi.",
    });

    const leadingSpaces100 = `${" ".repeat(100)}IŞIK`;
    const leadingNbsp100 = `${"\u00a0".repeat(100)}IŞIK`;
    const leadingSpaces120 = `${" ".repeat(120)}IŞIK`;
    const origin = applicationOrigin();

    for (const q of [leadingSpaces100, leadingNbsp100]) {
      const entriesRes = await getTopicEntries(db, {
        topicId: p2Topic.topic.id,
        viewer: null,
        page: 1,
        pageSize: 20,
        skip: 0,
        sort: "oldest",
        query: q,
      });
      expect(entriesRes.totalItems).toBe(2);
      expect(entriesRes.entries.map((entry) => entry.id).sort()).toEqual(
        [p2Entry.id, p2Seed.id].sort(),
      );

      const httpRes = await listTopicEntriesRoute(
        new NextRequest(
          `${origin}/api/v1/topics/${p2Topic.topic.id}/entries?q=${encodeURIComponent(q)}`,
        ),
        { params: Promise.resolve({ topicId: p2Topic.topic.id }) },
      );
      expect(httpRes.status).toBe(200);
      const httpBody = (await httpRes.json()) as {
        data: { id: string }[];
        meta: { totalItems: number };
      };
      expect(httpBody.meta.totalItems).toBe(2);
      expect(httpBody.data.map((entry) => entry.id).sort()).toEqual([p2Entry.id, p2Seed.id].sort());

      const [modUsers, modUsersTotal] = await getModerationUsers(db, adminActor, {
        query: q,
        skip: 0,
        take: 20,
      });
      expect(modUsersTotal).toBe(1);
      expect(modUsers.map((user) => user.id)).toEqual([author.id]);

      const [modTopics, modTopicsTotal] = await getModerationTopics(db, adminActor, {
        query: q,
        skip: 0,
        take: 20,
      });
      expect(modTopicsTotal).toBe(1);
      expect(modTopics.map((topic) => topic.id)).toEqual([p2Topic.topic.id]);
    }

    const [seedRows, seedTotal] = await getCanonicalSeedEntries(db, adminActor, {
      query: leadingSpaces120,
      skip: 0,
      take: 20,
    });
    expect(seedTotal).toBe(1);
    expect(seedRows.map((entry) => entry.id)).toEqual([p2Seed.id]);

    // P1a — READ COMMITTED altında iki okuma arasında gizleme ve seed bastırma sızmaz.
    let rcMutated = false;
    const rcResult = await db.$transaction(
      async (transaction) => {
        const proxied = new Proxy(transaction, {
          get(target, prop, receiver) {
            if (prop === "$queryRaw") {
              const originalQueryRaw = target.$queryRaw.bind(target) as (
                ...args: unknown[]
              ) => Promise<unknown>;
              return async (...args: unknown[]) => {
                const rows = await originalQueryRaw(...args);
                if (!rcMutated) {
                  rcMutated = true;
                  await db.entry.update({
                    where: { id: p2Entry.id },
                    data: { status: "HIDDEN", hiddenAt: new Date() },
                  });
                  await setCanonicalSeedEntrySuppression(db, adminActor, p2Seed.id, true, {
                    reason: "P1 READ COMMITTED yarış testi seed bastırma.",
                  });
                }
                return rows;
              };
            }
            return Reflect.get(target, prop, receiver);
          },
        });
        return listTopicEntries(proxied, {
          topicId: p2Topic.topic.id,
          includeAllHidden: false,
          skip: 0,
          take: 20,
          sort: "oldest",
          query: "IŞIK",
        });
      },
      { isolationLevel: "ReadCommitted" },
    );
    expect(rcMutated).toBe(true);
    expect(rcResult[0]).toEqual([]);
    expect(rcResult[1]).toBe(2);

    // P1b — getTopicEntries (RepeatableRead) tek snapshot tutarlılığını korur.
    const rrEntry = await createEntry(db, actor(author.id), otherTopic.topic.id, {
      body: "Işık snapshot koruma entry metni.",
    });
    let rrMutated = false;
    const proxiedDb = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === "$transaction") {
          return (
            work: (tx: Prisma.TransactionClient) => Promise<unknown>,
            options?: { isolationLevel?: Prisma.TransactionIsolationLevel },
          ) => {
            expect(options).toEqual({ isolationLevel: "RepeatableRead" });
            return target.$transaction(async (transaction) => {
              const proxiedTx = new Proxy(transaction, {
                get(txTarget, txProp, txReceiver) {
                  if (txProp === "$queryRaw") {
                    const originalQueryRaw = txTarget.$queryRaw.bind(txTarget) as (
                      ...args: unknown[]
                    ) => Promise<unknown>;
                    return async (...args: unknown[]) => {
                      const rows = await originalQueryRaw(...args);
                      if (!rrMutated) {
                        rrMutated = true;
                        await db.entry.update({
                          where: { id: rrEntry.id },
                          data: { status: "HIDDEN", hiddenAt: new Date() },
                        });
                      }
                      return rows;
                    };
                  }
                  return Reflect.get(txTarget, txProp, txReceiver);
                },
              });
              return work(proxiedTx);
            }, options);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const rrResult = await getTopicEntries(proxiedDb, {
      topicId: otherTopic.topic.id,
      viewer: null,
      page: 1,
      pageSize: 20,
      skip: 0,
      sort: "oldest",
      query: "IŞIK",
    });
    expect(rrMutated).toBe(true);
    expect(rrResult.totalItems).toBe(1);
    expect(rrResult.entries).toHaveLength(1);
    expect(rrResult.entries[0]).toMatchObject({ id: rrEntry.id, status: "ACTIVE" });

    // P2 (tur 2) — başlık ve seed filtreleri normalizeTopicTitle öncesinde erken kesilmez.
    const irmakTopic = await createTopic(author.id, "Irmak");
    const irmakSeed = await createEntry(
      db,
      { ...actor(author.id), origin: "SEED" },
      irmakTopic.topic.id,
      { body: "Irmak seed gövdesi." },
    );
    const zwjTitleB = `👨‍👩‍👧${"a".repeat(96)}b`;
    const zwjTitleC = `👨‍👩‍👧${"a".repeat(96)}c`;
    const zwjTopicB = await createTopic(author.id, zwjTitleB);
    const zwjTopicC = await createTopicWithFirstEntry(db, actor(author.id), {
      title: zwjTitleC,
      entryBody: "İkinci ZWJ başlık ilk entry.",
      canonicalOverride: true,
    });
    const zwjSeedB = await createEntry(
      db,
      { ...actor(author.id), origin: "SEED" },
      zwjTopicB.topic.id,
      { body: "Birinci ZWJ seed." },
    );
    await createEntry(db, { ...actor(author.id), origin: "SEED" }, zwjTopicC.topic.id, {
      body: "İkinci ZWJ seed.",
    });

    for (const q of [`${"\u2800".repeat(99)}IŞIK`, `${"\u2800".repeat(100)}IŞIK`]) {
      const [rows, total] = await getModerationTopics(db, adminActor, {
        query: q,
        skip: 0,
        take: 20,
      });
      expect(total).toBe(1);
      expect(rows.map((topic) => topic.id)).toEqual([p2Topic.topic.id]);
    }
    const [zwjTopics, zwjTopicsTotal] = await getModerationTopics(db, adminActor, {
      query: zwjTitleB,
      skip: 0,
      take: 20,
    });
    expect(zwjTopicsTotal).toBe(1);
    expect(zwjTopics.map((topic) => topic.id)).toEqual([zwjTopicB.topic.id]);
    const [overLimitTopics, overLimitTopicsTotal] = await getModerationTopics(db, adminActor, {
      query: `${zwjTitleB}x`,
      skip: 0,
      take: 20,
    });
    expect([overLimitTopics, overLimitTopicsTotal]).toEqual([[], 0]);

    for (const q of [`${"\u2800".repeat(119)}IŞIK`, `${"\u2800".repeat(120)}IŞIK`]) {
      const [rows, total] = await getCanonicalSeedEntries(db, adminActor, {
        query: q,
        skip: 0,
        take: 20,
      });
      expect(total).toBe(1);
      expect(rows.map((entry) => entry.id)).toEqual([p2Seed.id]);
      expect(rows.map((entry) => entry.id)).not.toContain(irmakSeed.id);
    }
    const [zwjSeeds, zwjSeedsTotal] = await getCanonicalSeedEntries(db, adminActor, {
      query: zwjTitleB,
      skip: 0,
      take: 20,
    });
    expect(zwjSeedsTotal).toBe(1);
    expect(zwjSeeds.map((entry) => entry.id)).toEqual([zwjSeedB.id]);

    // P2 (tur 3) — NFKC sonrası >120 karakterlik seed gövdesi kesilerek ilgisiz kayıt eşlemez.
    const unrelatedFfiTopic = await createTopic(author.id, "Alakasız Başlık");
    await createEntry(db, { ...actor(author.id), origin: "SEED" }, unrelatedFfiTopic.topic.id, {
      body: "ffi içeren ilgisiz seed gövdesi.",
    });
    const ffiBTopic = await createTopic(author.id, "ffi b başlığı");
    const ffiBSeed = await createEntry(
      db,
      { ...actor(author.id), origin: "SEED" },
      ffiBTopic.topic.id,
      { body: "Başka seed metni." },
    );
    const ffiBcSeed = await createEntry(
      db,
      { ...actor(author.id), origin: "SEED" },
      unrelatedFfiTopic.topic.id,
      { body: "ffi bc içeren gövde." },
    );
    const expandedFfiQuery = `ﬃ${" ".repeat(117)}b`;
    const compactExpandedFfi = compactSeedFilterQuery(expandedFfiQuery);
    expect(compactExpandedFfi).toEqual({ query: "ffi b", topicOnly: true });
    for (const input of [{ query: expandedFfiQuery }, compactExpandedFfi]) {
      const [rows, total] = await getCanonicalSeedEntries(db, adminActor, {
        ...input,
        skip: 0,
        take: 20,
      });
      expect(total).toBe(1);
      expect(rows.map((entry) => entry.id)).toEqual([ffiBSeed.id]);
    }
    const [ffiBcRows, ffiBcTotal] = await getCanonicalSeedEntries(db, adminActor, {
      query: "ffi bc",
      skip: 0,
      take: 20,
    });
    expect(ffiBcTotal).toBe(1);
    expect(ffiBcRows.map((entry) => entry.id)).toEqual([ffiBcSeed.id]);

    // P3 (tur 4) — 101. karakter boşluksa sıkıştırılmış sorgu 100 karakterlik kaydı eşlemez.
    const hundredATitle = "a".repeat(100);
    const hundredATopic = await createTopicWithFirstEntry(db, actor(author.id), {
      title: hundredATitle,
      entryBody: "Yüz karakterlik başlık ilk entry.",
      canonicalOverride: true,
    });
    const [matchedHundredTopics, matchedHundredTopicsTotal] = await getModerationTopics(
      db,
      adminActor,
      { query: hundredATitle, skip: 0, take: 20 },
    );
    expect(matchedHundredTopicsTotal).toBe(1);
    expect(matchedHundredTopics.map((topic) => topic.id)).toEqual([hundredATopic.topic.id]);
    const spacedOverflow = `${hundredATitle} b`;
    for (const q of [spacedOverflow, compactModerationTopicFilterQuery(spacedOverflow)]) {
      const [rows, total] = await getModerationTopics(db, adminActor, {
        query: q,
        skip: 0,
        take: 20,
      });
      expect([rows, total]).toEqual([[], 0]);
    }
    const nfkcHundredDisplayName = `${"ﬃ".repeat(33)}a`;
    const nfkcHundredQuery = `${"ffi".repeat(33)}a`;
    const hundredAUser = await createUser("hundred_a_user");
    await db.user.update({
      where: { id: hundredAUser.id },
      data: { displayName: nfkcHundredDisplayName },
    });
    const [matchedHundredUsers, matchedHundredUsersTotal] = await getModerationUsers(
      db,
      adminActor,
      { query: nfkcHundredQuery, skip: 0, take: 20 },
    );
    expect(matchedHundredUsersTotal).toBe(1);
    expect(matchedHundredUsers.map((user) => user.id)).toEqual([hundredAUser.id]);
    const spacedOverflowUser = `${nfkcHundredQuery} b`;
    for (const q of [spacedOverflowUser, compactModerationUserFilterQuery(spacedOverflowUser)]) {
      const [rows, total] = await getModerationUsers(db, adminActor, {
        query: q,
        skip: 0,
        take: 20,
      });
      expect([rows, total]).toEqual([[], 0]);
    }
  });

  it("scopes dashboard contact, revival and appeal queues by live role and capability without leaking content", async () => {
    assertRouteDatabaseIsIntegrationDatabase();
    const reporter = await createUser("dash_q_reporter");
    const author = await createUser("dash_q_author");
    const capabilityAdmin = await createUser("dash_q_admin");
    const plainMod = await createUser("dash_q_plain_mod");
    const formatMod = await createUser("dash_q_format_mod");
    const legalMod = await createUser("dash_q_legal_mod");
    const appealMod = await createUser("dash_q_appeal_mod");
    const capUser = await createUser("dash_q_cap_user");
    const suspendedMod = await createUser("dash_q_suspended_mod");
    const agentAdmin = await createUser("dash_q_agent_admin");

    await integrationDatabase.user.update({
      where: { id: capabilityAdmin.id },
      data: { role: "ADMIN" },
    });
    await integrationDatabase.user.updateMany({
      where: { id: { in: [plainMod.id, formatMod.id, legalMod.id, appealMod.id] } },
      data: { role: "MODERATOR" },
    });
    await integrationDatabase.user.update({
      where: { id: suspendedMod.id },
      data: { role: "MODERATOR", status: "SUSPENDED" },
    });
    await integrationDatabase.user.update({
      where: { id: agentAdmin.id },
      data: { kind: "AGENT", loginDisabled: true },
    });

    const [, , , appealCapability] = await Promise.all([
      grantGammazCapability(reporter.id, plainMod.id),
      grantReviewCapability(formatMod.id, "FORMAT_MODERATOR", plainMod.id),
      grantReviewCapability(legalMod.id, "LEGAL_REVIEWER", capabilityAdmin.id),
      grantReviewCapability(appealMod.id, "APPEAL_DECIDER", capabilityAdmin.id),
      grantReviewCapability(capUser.id, "APPEAL_DECIDER", plainMod.id),
      grantReviewCapability(suspendedMod.id, "APPEAL_DECIDER", plainMod.id),
      grantReviewCapability(agentAdmin.id, "APPEAL_DECIDER", plainMod.id),
    ]);

    // 1. İletişim iletileri: 1 OPEN, 1 HANDLED.
    const secretContactText = "Gizli iletişim gövdesi panoya asla sızmamalı.";
    const secretReplyEmail = "gizli-iletisim@example.test";
    const openMessage = await submitContactMessage(
      integrationDatabase,
      {
        kind: "CONTENT_REMOVAL",
        message: secretContactText,
        subjectPath: "/son",
        replyEmail: secretReplyEmail,
      },
      { ip: "203.0.113.41", submitterId: null, requestId: randomUUID() },
    );
    const handledMessage = await submitContactMessage(
      integrationDatabase,
      {
        kind: "OTHER",
        message: "Bu ileti panoda açık sayılmadan önce ele alınacak.",
      },
      { ip: "203.0.113.42", submitterId: null, requestId: randomUUID() },
    );
    await resolveContactMessage(integrationDatabase, actor(plainMod.id), handledMessage.id, {
      note: "Önceden değerlendirilip kapatıldı.",
    });

    // 2. Canlandırma ve itiraz: 1 açık canlandırma, 1 açık itiraz, 1 kapanmış çöp vakasında kararsız canlandırma.
    const openRevivalTopic = await createTopic(author.id, "Pano Açık Canlandırma");
    await deleteEntry(integrationDatabase, actor(author.id), openRevivalTopic.entry.id);
    await requestEntryRevival(integrationDatabase, actor(author.id), openRevivalTopic.entry.id, {
      body: "Açık canlandırma kuyruğunda sayılması gereken somut düzeltilmiş entry metni.",
    });

    const openAppealTopic = await createTopic(author.id, "Pano Açık İtiraz");
    await deleteEntry(integrationDatabase, actor(author.id), openAppealTopic.entry.id);
    const rejectedRevival = await requestEntryRevival(
      integrationDatabase,
      actor(author.id),
      openAppealTopic.entry.id,
      { body: "Reddedildikten sonra itiraza taşınacak somut düzeltilmiş entry metni." },
    );
    await decideEntryRevival(
      integrationDatabase,
      actor(appealMod.id),
      rejectedRevival.id,
      "REJECTED",
      { rationale: "İtiraz akışını sınamak için reddedildi." },
    );
    const secretDefense = "Gizli itiraz savunması panoya asla sızmamalı.";
    await submitEntryAppeal(integrationDatabase, actor(author.id), openAppealTopic.entry.id, {
      correction: "Başlık kavramına ilişkin somut düzeltme özeti.",
      defense: secretDefense,
    });

    const closedTrashTopic = await createTopic(author.id, "Pano Kapanmış Çöp");
    await deleteEntry(integrationDatabase, actor(author.id), closedTrashTopic.entry.id);
    await requestEntryRevival(integrationDatabase, actor(author.id), closedTrashTopic.entry.id, {
      body: "Kapanmış çöp vakasındaki bu istek açık sayılmamalıdır.",
    });
    await integrationDatabase.entryTrashCase.updateMany({
      where: { entryId: closedTrashTopic.entry.id, closedAt: null },
      data: { closedAt: new Date() },
    });

    // 3. FORMAT ve LEGAL Gammaz bildirimleri (aynı raporlayan için ayrı hedefler).
    const formatReportTopic = await createTopic(author.id, "Pano Format Bildirimi");
    const legalReportTopic = await createTopic(author.id, "Pano Hukuk Bildirimi");
    await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "TOPIC",
      targetId: formatReportTopic.topic.id,
      reason: "TOPIC_CANONICALIZATION_REQUEST",
      details: "Format kuyruğu için kanonik ad önerisi.",
      evidence: { suggestedTitle: "pano format bildirimi" },
    });
    await createReport(integrationDatabase, actor(reporter.id), {
      targetType: "TOPIC",
      targetId: legalReportTopic.topic.id,
      reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK",
      details: "Hukuk kuyruğu için ticari risk bildirimi.",
      evidence: { legalRiskCategory: "COMMERCIAL_RISK" },
    });

    // 4. Yetkisiz hesaplar 403 alır.
    await expect(
      getModerationDashboard(integrationDatabase, actor(capUser.id)),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      getModerationDashboard(integrationDatabase, actor(suspendedMod.id)),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      getModerationDashboard(integrationDatabase, {
        ...actor(agentAdmin.id),
        actorKind: "AGENT",
        actorRole: "ADMIN",
      }),
    ).rejects.toMatchObject({ status: 403 });

    // 5. Yetkisiz aktif moderatör yalnız iletişim sayısını görür; inceleme kuyruğu anahtarları yoktur (uygulama + HTTP).
    const plainDashboard = await getModerationDashboard(integrationDatabase, actor(plainMod.id));
    expect(plainDashboard).toMatchObject({ openReports: 0, openContactMessages: 1 });
    expect(plainDashboard).not.toHaveProperty("openRevivalRequests");
    expect(plainDashboard).not.toHaveProperty("openAppeals");
    const plainSession = await createPersistedSession(plainMod.id);
    const plainHttpResponse = await getDashboardResponse(
      new NextRequest(applicationOrigin() + "/api/v1/moderation/dashboard", {
        headers: { cookie: sessionCookie(plainSession.token, plainSession.csrfToken) },
      }),
    );
    expect(plainHttpResponse.status).toBe(200);
    expect(plainHttpResponse.headers.get("cache-control")).toBe("private, no-store");
    const plainHttpBody = (await plainHttpResponse.json()) as { data: Record<string, unknown> };
    expect(plainHttpBody.data).toMatchObject({ openReports: 0, openContactMessages: 1 });
    expect(plainHttpBody.data).not.toHaveProperty("openRevivalRequests");
    expect(plainHttpBody.data).not.toHaveProperty("openAppeals");

    // 6. Yalnız FORMAT_MODERATOR ve yalnız LEGAL_REVIEWER kendi raporunu ve iletişim sayısını görür; inceleme kuyruğu anahtarları yoktur.
    const formatDashboard = await getModerationDashboard(integrationDatabase, actor(formatMod.id));
    expect(formatDashboard).toMatchObject({ openReports: 1, openContactMessages: 1 });
    expect(formatDashboard).not.toHaveProperty("openRevivalRequests");
    expect(formatDashboard).not.toHaveProperty("openAppeals");
    const legalDashboard = await getModerationDashboard(integrationDatabase, actor(legalMod.id));
    expect(legalDashboard).toMatchObject({ openReports: 1, openContactMessages: 1 });
    expect(legalDashboard).not.toHaveProperty("openRevivalRequests");
    expect(legalDashboard).not.toHaveProperty("openAppeals");

    // 7. APPEAL_DECIDER moderatör HTTP yanıtında tüm açık kuyrukları gizli içerik sızdırmadan görür.
    const appealSession = await createPersistedSession(appealMod.id);
    const httpResponse = await getDashboardResponse(
      new NextRequest(applicationOrigin() + "/api/v1/moderation/dashboard", {
        headers: { cookie: sessionCookie(appealSession.token, appealSession.csrfToken) },
      }),
    );
    expect(httpResponse.status).toBe(200);
    expect(httpResponse.headers.get("cache-control")).toBe("private, no-store");
    const rawBody = await httpResponse.text();
    expect(rawBody).not.toContain(secretContactText);
    expect(rawBody).not.toContain(secretReplyEmail);
    expect(rawBody).not.toContain(secretDefense);
    const parsedBody = JSON.parse(rawBody) as { data: Record<string, unknown> };
    expect(parsedBody.data).toMatchObject({
      openReports: 0,
      openContactMessages: 1,
      openRevivalRequests: 1,
      openAppeals: 1,
    });

    // 8. Eşzamanlı yetki iptali pano okumasından önce serileşir ve anahtarlar hemen kalkar; iletişim iletisi ele alınınca sayaç 0 olur.
    const heldCapability = await holdModerationCapabilityRowLock(appealCapability.id);
    const revocationOutcome = setUserModerationCapability(
      integrationDatabase,
      actor(capabilityAdmin.id),
      appealMod.id,
      "APPEAL_DECIDER",
      false,
      { reason: "Pano yetki iptali yarış testi gerekçesi." },
    ).then(
      () => ({ status: "fulfilled" as const }),
      (rejection: unknown) => ({ status: "rejected" as const, reason: rejection }),
    );
    try {
      await waitForBlockedCapabilityUpdate();
      const concurrentDashboard = getModerationDashboard(
        integrationDatabase,
        actor(appealMod.id),
      ).then(
        (value) => ({ status: "fulfilled" as const, value }),
        (rejection: unknown) => ({ status: "rejected" as const, reason: rejection }),
      );
      await waitForBlockedUserMutationLock();
      await heldCapability.release();

      expect(await revocationOutcome).toEqual({ status: "fulfilled" });
      const dashboardOutcome = await concurrentDashboard;
      expect(dashboardOutcome.status).toBe("fulfilled");
      if (dashboardOutcome.status !== "fulfilled") {
        throw new Error("Beklenen pano yanıtı alınamadı.");
      }
      expect(dashboardOutcome.value).toMatchObject({ openContactMessages: 1 });
      expect(dashboardOutcome.value).not.toHaveProperty("openRevivalRequests");
      expect(dashboardOutcome.value).not.toHaveProperty("openAppeals");
    } finally {
      await heldCapability.release();
    }

    await resolveContactMessage(integrationDatabase, actor(plainMod.id), openMessage.id, {
      note: "Değerlendirilip kapatıldı.",
    });
    const afterResolve = await getModerationDashboard(integrationDatabase, actor(plainMod.id));
    expect(afterResolve).toMatchObject({ openContactMessages: 0 });
  });
});
