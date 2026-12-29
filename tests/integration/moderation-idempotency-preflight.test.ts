import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as approveWriter } from "@/app/api/v1/admin/users/[userId]/approve-writer/route";
import { POST as restoreSeedEntry } from "@/app/api/v1/admin/seed-entries/[entryId]/restore/route";
import { POST as suppressSeedEntry } from "@/app/api/v1/admin/seed-entries/[entryId]/suppress/route";
import { POST as rejectReport } from "@/app/api/v1/moderation/reports/[reportId]/reject/route";
import { POST as resolveReport } from "@/app/api/v1/moderation/reports/[reportId]/resolve/route";
import { POST as hideTopic } from "@/app/api/v1/moderation/topics/[topicId]/hide/route";
import { POST as renameTopic } from "@/app/api/v1/moderation/topics/[topicId]/rename/route";
import { POST as suspendUser } from "@/app/api/v1/moderation/users/[userId]/suspend/route";
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from "@/config/app";
import { sha256 } from "@/lib/security/crypto";
import type { ActorContext } from "@/modules/auth/domain/actor";
import { setModeratorRole, setTopicVisibility } from "@/modules/moderation/application/actions";
import { decideReport } from "@/modules/moderation/application/reports";
import { RATE_LIMIT_RULES } from "@/modules/rate-limit/domain/rules";
import {
  closeIntegrationDatabase,
  integrationDatabase,
  resetIntegrationDatabase,
} from "./database";

const passwordHash = "moderation-idempotency-test-password-hash";

async function createUser(username: string, role: "USER" | "MODERATOR" | "ADMIN" = "USER") {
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
      passwordHash,
      termsVersion: "1.0",
      termsAcceptedAt: new Date(),
    },
  });
}

async function grantFormatCapability(userId: string) {
  return integrationDatabase.userModerationCapability.create({
    data: {
      userId,
      grantedById: userId,
      capability: "FORMAT_MODERATOR",
    },
  });
}

async function createPersistedSession(userId: string) {
  const token = `session-${randomUUID()}`;
  const csrfToken = `csrf-${randomUUID()}`;
  await integrationDatabase.session.create({
    data: {
      userId,
      tokenHash: sha256(token),
      csrfTokenHash: sha256(csrfToken),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });
  return { token, csrfToken };
}

function applicationOrigin(): string {
  return new URL(process.env.APP_URL ?? "http://localhost:3000").origin;
}

function moderationRequest(
  path: string,
  session: { token: string; csrfToken: string },
  idempotencyKey: string,
  body: object,
): NextRequest {
  const origin = applicationOrigin();
  return new NextRequest(`${origin}/api/v1/moderation/${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: [
        `${SESSION_COOKIE_NAME}=${encodeURIComponent(session.token)}`,
        `${CSRF_COOKIE_NAME}=${encodeURIComponent(session.csrfToken)}`,
      ].join("; "),
      Origin: origin,
      "X-CSRF-Token": session.csrfToken,
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(body),
  });
}

async function callHide(
  topicId: string,
  session: { token: string; csrfToken: string },
  idempotencyKey: string,
) {
  return hideTopic(
    moderationRequest(`topics/${topicId}/hide`, session, idempotencyKey, {
      reason: "Idempotency preflight doğrulaması için yeterli açıklama.",
    }),
    {
      params: Promise.resolve({ topicId }),
    },
  );
}

function suspendRequest(
  userId: string,
  session: { token: string; csrfToken: string },
  idempotencyKey: string,
): NextRequest {
  const origin = applicationOrigin();
  return new NextRequest(`${origin}/api/v1/moderation/users/${userId}/suspend`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: [
        `${SESSION_COOKIE_NAME}=${encodeURIComponent(session.token)}`,
        `${CSRF_COOKIE_NAME}=${encodeURIComponent(session.csrfToken)}`,
      ].join("; "),
      Origin: origin,
      "X-CSRF-Token": session.csrfToken,
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ reason: "Hedef yetki değişimi replay kontrolü için açıklama." }),
  });
}

async function callSuspend(
  userId: string,
  session: { token: string; csrfToken: string },
  idempotencyKey: string,
) {
  return suspendUser(suspendRequest(userId, session, idempotencyKey), {
    params: Promise.resolve({ userId }),
  });
}

function approveWriterRequest(
  userId: string,
  session: { token: string; csrfToken: string },
  idempotencyKey: string,
): NextRequest {
  const origin = applicationOrigin();
  return new NextRequest(`${origin}/api/v1/admin/users/${userId}/approve-writer`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: [
        `${SESSION_COOKIE_NAME}=${encodeURIComponent(session.token)}`,
        `${CSRF_COOKIE_NAME}=${encodeURIComponent(session.csrfToken)}`,
      ].join("; "),
      Origin: origin,
      "X-CSRF-Token": session.csrfToken,
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ reason: "Yazar başvurusu admin tarafından doğrulandı ve onaylandı." }),
  });
}

async function callApproveWriter(
  userId: string,
  session: { token: string; csrfToken: string },
  idempotencyKey: string,
) {
  return approveWriter(approveWriterRequest(userId, session, idempotencyKey), {
    params: Promise.resolve({ userId }),
  });
}

async function createSeedEntryFixture(authorId: string) {
  const topic = await integrationDatabase.topic.create({
    data: {
      title: "Seed görünürlük preflight başlığı",
      normalizedTitle: "seed gorunurluk preflight basligi",
      slug: `seed-preflight-${randomUUID()}`,
      createdById: authorId,
    },
  });
  return integrationDatabase.entry.create({
    data: {
      topicId: topic.id,
      authorId,
      origin: "SEED",
      body: "Korunan seed entry görünürlük ön denetimi sınaması için yeterince uzundur.",
      normalizedBody: "korunan seed entry gorunurluk on denetimi sinamasi icin yeterince uzundur",
    },
  });
}

function seedVisibilityRequest(
  entryId: string,
  action: "suppress" | "restore",
  session: { token: string; csrfToken: string },
  idempotencyKey: string,
  reason: string,
): NextRequest {
  const origin = applicationOrigin();
  return new NextRequest(`${origin}/api/v1/admin/seed-entries/${entryId}/${action}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: [
        `${SESSION_COOKIE_NAME}=${encodeURIComponent(session.token)}`,
        `${CSRF_COOKIE_NAME}=${encodeURIComponent(session.csrfToken)}`,
      ].join("; "),
      Origin: origin,
      "X-CSRF-Token": session.csrfToken,
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({ reason }),
  });
}

async function callSeedVisibility(
  entryId: string,
  action: "suppress" | "restore",
  session: { token: string; csrfToken: string },
  idempotencyKey: string,
  reason: string,
) {
  const handler = action === "suppress" ? suppressSeedEntry : restoreSeedEntry;
  return handler(seedVisibilityRequest(entryId, action, session, idempotencyKey, reason), {
    params: Promise.resolve({ entryId }),
  });
}

beforeEach(async () => {
  await resetIntegrationDatabase();
});

afterAll(async () => {
  await closeIntegrationDatabase();
});

describe("moderation idempotency preflight", () => {
  it("executes an idempotent admin writer approval exactly once", async () => {
    const admin = await createUser("writer_approval_replay_admin");
    const pendingWriter = await createUser("writer_approval_replay_target");
    await integrationDatabase.user.update({
      where: { id: admin.id },
      data: { role: "ADMIN" },
    });
    await integrationDatabase.user.update({
      where: { id: pendingWriter.id },
      data: { writerApproved: false },
    });
    const session = await createPersistedSession(admin.id);
    const idempotencyKey = randomUUID();

    const first = await callApproveWriter(pendingWriter.id, session, idempotencyKey);
    expect(first.status).toBe(200);
    expect(first.headers.get("Idempotent-Replay")).toBeNull();
    await expect(first.json()).resolves.toMatchObject({ data: { writerApproved: true } });

    const replay = await callApproveWriter(pendingWriter.id, session, idempotencyKey);
    expect(replay.status).toBe(200);
    expect(replay.headers.get("Idempotent-Replay")).toBe("true");
    await expect(replay.json()).resolves.toMatchObject({ data: { writerApproved: true } });
    expect(
      await integrationDatabase.moderationAction.count({
        where: { targetId: pendingWriter.id, actionType: "USER_WRITER_APPROVED" },
      }),
    ).toBe(1);
    expect(
      await integrationDatabase.auditLog.count({
        where: { entityId: pendingWriter.id, action: "user.writer_approved" },
      }),
    ).toBe(1);
    expect(
      await integrationDatabase.outboxEvent.count({
        where: { aggregateId: pendingWriter.id, eventType: "user.writer_approved" },
      }),
    ).toBe(1);
  });

  it("rejects a stored writer-approval replay once writer intake is closed (Astra #365)", async () => {
    const admin = await createUser("writer_intake_replay_admin");
    const pendingWriter = await createUser("writer_intake_replay_target");
    await integrationDatabase.user.update({ where: { id: admin.id }, data: { role: "ADMIN" } });
    await integrationDatabase.user.update({
      where: { id: pendingWriter.id },
      data: { writerApproved: false },
    });
    const session = await createPersistedSession(admin.id);
    const idempotencyKey = randomUUID();
    expect((await callApproveWriter(pendingWriter.id, session, idempotencyKey)).status).toBe(200);

    process.env.WRITER_INTAKE = "closed";
    try {
      const bucketBefore = (await integrationDatabase.rateLimitBucket.findFirstOrThrow()).count;
      const replay = await callApproveWriter(pendingWriter.id, session, idempotencyKey);
      expect(replay.status).toBe(409);
      expect(replay.headers.get("Idempotent-Replay")).toBeNull();
      await expect(replay.json()).resolves.toMatchObject({
        error: { code: "WRITER_INTAKE_CLOSED" },
      });
      // Kapı hız sınırından sonra çalışır: istek kotaya sayılır, dolu kovada 429 döner.
      const bucket = await integrationDatabase.rateLimitBucket.findFirstOrThrow();
      expect(bucket.count).toBe(bucketBefore + 1);
      await integrationDatabase.rateLimitBucket.update({
        where: { id: bucket.id },
        data: { count: RATE_LIMIT_RULES.moderationCommand.limit },
      });
      const limited = await callApproveWriter(pendingWriter.id, session, idempotencyKey);
      expect(limited.status).toBe(429);
      expect(limited.headers.get("Retry-After")).not.toBeNull();
      await expect(limited.json()).resolves.toMatchObject({ error: { code: "RATE_LIMITED" } });

      // Admin olmayan hesap kapı yerine yetki hatası alır.
      const moderator = await createUser("writer_intake_replay_moderator", "MODERATOR");
      const moderatorSession = await createPersistedSession(moderator.id);
      const forbidden = await callApproveWriter(pendingWriter.id, moderatorSession, randomUUID());
      expect(forbidden.status).toBe(403);
      await expect(forbidden.json()).resolves.toMatchObject({ error: { code: "FORBIDDEN" } });
    } finally {
      process.env.WRITER_INTAKE = "open";
    }
  });

  it("rejects a stored replay after the format capability is revoked", async () => {
    const moderator = await createUser("replay_demoted_moderator", "MODERATOR");
    const capability = await grantFormatCapability(moderator.id);
    const author = await createUser("replay_demoted_author");
    const topic = await integrationDatabase.topic.create({
      data: {
        title: "Replay yetki kontrolü",
        normalizedTitle: "replay yetki kontrolu",
        slug: "replay-yetki-kontrolu",
        createdById: author.id,
      },
    });
    const session = await createPersistedSession(moderator.id);
    const idempotencyKey = randomUUID();

    const first = await callHide(topic.id, session, idempotencyKey);
    expect(first.status).toBe(200);
    expect(first.headers.get("Idempotent-Replay")).toBeNull();

    await integrationDatabase.userModerationCapability.update({
      where: { id: capability.id },
      data: {
        revokedAt: new Date(),
        revokedById: moderator.id,
        revocationReason: "Idempotent replay öncesi capability geri alındı.",
      },
    });

    const replay = await callHide(topic.id, session, idempotencyKey);
    expect(replay.status).toBe(403);
    expect(replay.headers.get("Idempotent-Replay")).toBeNull();
    await expect(replay.json()).resolves.toMatchObject({
      error: { code: "MODERATION_CAPABILITY_REQUIRED" },
    });
    expect(await integrationDatabase.idempotencyRecord.count()).toBe(1);
    expect(await integrationDatabase.moderationAction.count()).toBe(1);
    expect(await integrationDatabase.rateLimitBucket.findFirst()).toMatchObject({ count: 2 });
  });

  it("inceleme yetkisi yoksa karar ve içerik işlemi raporun varlığını veya türünü açıklamaz", async () => {
    const db = integrationDatabase;
    const reviewer = await createUser("no_track_review", "MODERATOR");
    const owner = await createUser("no_track_owner");
    const reporter = await createUser("no_track_report");
    const actor: ActorContext = {
      actorId: reviewer.id,
      actorKind: "HUMAN",
      actorRole: "MODERATOR",
      origin: "API",
      requestId: randomUUID(),
    };
    const session = await createPersistedSession(reviewer.id);
    const title = "inceleme izni denemesi";
    const { id: topicId } = await db.topic.create({
      data: { title, normalizedTitle: title, slug: "inceleme-izni", createdById: owner.id },
    });
    const data = { targetId: topicId, targetType: "TOPIC" as const, reporterId: reporter.id };
    const other = await createUser("no_track_legacy");
    const legacy = await db.report.create({
      data: { ...data, reporterId: other.id, reason: "OFF_TOPIC", details: "Tarihsel kayıt" },
    });
    const current = await db.report.create({
      data: {
        ...data,
        reason: "TOPIC_CANONICALIZATION_REQUEST",
        evidence: { suggestedTitle: "Yeni ad" },
      },
    });
    const reason = "Yetkisiz kişi bu işleme devam edemez.";
    const decision = { resolutionNote: reason };
    const required = { status: 403, code: "MODERATION_CAPABILITY_REQUIRED" };
    for (const reportId of [randomUUID(), legacy.id, current.id]) {
      const linked = { reason, sourceReportId: reportId };
      await expect
        .soft(decideReport(db, actor, reportId, "ACCEPTED", decision))
        .rejects.toMatchObject(required);
      await expect
        .soft(setTopicVisibility(db, actor, topicId, true, linked))
        .rejects.toMatchObject(required);
      const params = Promise.resolve({ reportId });
      for (const response of [
        await resolveReport(
          moderationRequest(`reports/${reportId}/resolve`, session, randomUUID(), decision),
          { params },
        ),
        await rejectReport(
          moderationRequest(`reports/${reportId}/reject`, session, randomUUID(), decision),
          { params },
        ),
        await hideTopic(
          moderationRequest(`topics/${topicId}/hide`, session, randomUUID(), linked),
          { params: Promise.resolve({ topicId }) },
        ),
      ]) {
        expect.soft(response.status).toBe(403);
        expect.soft(await response.json()).toMatchObject({ error: { code: required.code } });
        expect.soft(response.headers.get("Idempotent-Replay")).toBeNull();
      }
    }
    expect(await db.idempotencyRecord.count()).toBe(0);
    expect(await db.gammazDecision.count()).toBe(0);
    expect(await db.moderationAction.count()).toBe(0);
  });

  it.each(["FORMAT_MODERATOR", "LEGAL_REVIEWER"] as const)(
    "rolü geri alınan kişinin %s kaydı yeni işleme veya kayıtlı yanıta yetmez",
    async (capability) => {
      const db = integrationDatabase;
      const admin = await createUser("role_admin", "ADMIN");
      const reviewer = await createUser("role_reviewer", "MODERATOR");
      const owner = await createUser("role_owner");
      const reporter = await createUser("role_reporter");
      const actor: ActorContext = {
        actorId: reviewer.id,
        actorKind: "HUMAN",
        actorRole: "MODERATOR",
        origin: "API",
        requestId: randomUUID(),
      };
      await db.userModerationCapability.create({
        data: { userId: reviewer.id, grantedById: reviewer.id, capability },
      });
      async function fixture(suffix: string) {
        const title = `inceleme ${suffix}`;
        const topic = await db.topic.create({
          data: {
            title,
            normalizedTitle: title,
            slug: `inceleme-${suffix}`,
            createdById: owner.id,
          },
        });
        const report = await db.report.create({
          data: {
            reporterId: reporter.id,
            targetType: "TOPIC",
            targetId: topic.id,
            ...(capability === "LEGAL_REVIEWER"
              ? {
                  reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK" as const,
                  evidence: { legalRiskCategory: "COMMERCIAL_RISK" },
                }
              : {
                  reason: "TOPIC_CANONICALIZATION_REQUEST" as const,
                  evidence: { suggestedTitle: "Önerilen başlık" },
                }),
          },
        });
        return { topicId: topic.id, reportId: report.id };
      }
      const session = await createPersistedSession(reviewer.id);
      const reason = "Örnek bildirimin inceleme sonucu.";
      const decision = { resolutionNote: reason };
      const first = await fixture("ilk");
      const next = await fixture("sonra");
      const direct = await fixture("servis");
      const command = await fixture("gizleme");
      const declined = await fixture("olumsuz");
      await decideReport(db, actor, command.reportId, "ACCEPTED", decision);
      await decideReport(db, actor, declined.reportId, "REJECTED", decision);
      const adminActor: ActorContext = { ...actor, actorId: admin.id, actorRole: "ADMIN" };
      // Yalnız diğer hattı inceleyebilen kişi kararı veya hedef eşleşmesini öğrenememeli.
      await db.userModerationCapability.create({
        data: {
          userId: admin.id,
          grantedById: admin.id,
          capability: capability === "LEGAL_REVIEWER" ? "FORMAT_MODERATOR" : "LEGAL_REVIEWER",
        },
      });
      const adminSession = await createPersistedSession(admin.id);
      const title = "yönetici başlığı";
      const own = await db.topic.create({
        data: { title, normalizedTitle: title, slug: "yonetici-basligi", createdById: admin.id },
      });
      const required = { status: 403, code: "MODERATION_CAPABILITY_REQUIRED" };
      for (const [reportId, topicId] of [
        [next.reportId, next.topicId],
        [declined.reportId, declined.topicId],
        [command.reportId, command.topicId],
        [command.reportId, next.topicId],
        [command.reportId, randomUUID()],
        [command.reportId, own.id],
      ] as const) {
        await expect
          .soft(decideReport(db, adminActor, reportId, "ACCEPTED", decision))
          .rejects.toMatchObject(required);
        const linked = { reason, sourceReportId: reportId };
        await expect
          .soft(setTopicVisibility(db, adminActor, topicId, true, linked))
          .rejects.toMatchObject(required);
        const denied = await hideTopic(
          moderationRequest(`topics/${topicId}/hide`, adminSession, randomUUID(), linked),
          { params: Promise.resolve({ topicId }) },
        );
        expect.soft(denied.status).toBe(403);
        expect.soft(await denied.json()).toMatchObject({
          error: {
            code: required.code,
            message: expect.not.stringMatching(/FORMAT_MODERATOR|LEGAL_REVIEWER/),
          },
        });
      }
      if (capability === "FORMAT_MODERATOR") {
        // Yalnız hukuk yetkisiyle kaynaksız işlem yapılamaz. Hedefin sahibi de varlığı da açıklanmaz.
        for (const topicId of [own.id, randomUUID()]) {
          await expect
            .soft(setTopicVisibility(db, adminActor, topicId, true, { reason }))
            .rejects.toMatchObject(required);
          const denied = await hideTopic(
            moderationRequest(`topics/${topicId}/hide`, adminSession, randomUUID(), { reason }),
            { params: Promise.resolve({ topicId }) },
          );
          expect.soft(denied.status).toBe(403);
          expect.soft(await denied.json()).toMatchObject({ error: { code: required.code } });
        }
      }
      const mine = await db.topic.create({
        data: {
          title: "kendi başlığım",
          normalizedTitle: "kendi başlığım",
          slug: "benim-basligim",
          createdById: reviewer.id,
        },
      });
      for (const [reportId, status, code] of [
        [next.reportId, 409, "MODERATION_DECISION_REQUIRED"],
        [declined.reportId, 409, "MODERATION_DECISION_REQUIRED"],
        [command.reportId, 422, "MODERATION_DECISION_TARGET_MISMATCH"],
      ] as const) {
        const linked = { reason, sourceReportId: reportId };
        await expect
          .soft(setTopicVisibility(db, actor, mine.id, true, linked))
          .rejects.toMatchObject({ status, code });
        const response = await hideTopic(
          moderationRequest(`topics/${mine.id}/hide`, session, randomUUID(), linked),
          { params: Promise.resolve({ topicId: mine.id }) },
        );
        expect.soft(response.status).toBe(status);
        expect.soft(await response.json()).toMatchObject({ error: { code } });
      }
      const decide = (reportId: string, key: string) =>
        resolveReport(moderationRequest(`reports/${reportId}/resolve`, session, key, decision), {
          params: Promise.resolve({ reportId }),
        });
      const actionFor = (reportId: string) =>
        capability === "LEGAL_REVIEWER" ? { reason, sourceReportId: reportId } : { reason };
      const action = actionFor(first.reportId);
      const hide = (key: string) =>
        hideTopic(moderationRequest(`topics/${first.topicId}/hide`, session, key, action), {
          params: Promise.resolve({ topicId: first.topicId }),
        });
      const resolveKey = randomUUID();
      const hideKey = randomUUID();
      expect((await decide(first.reportId, resolveKey)).status).toBe(200);
      expect((await hide(hideKey)).status).toBe(200);
      expect((await decide(first.reportId, resolveKey)).headers.get("Idempotent-Replay")).toBe(
        "true",
      );
      expect((await hide(hideKey)).headers.get("Idempotent-Replay")).toBe("true");
      await setModeratorRole(db, adminActor, reviewer.id, false, { reason });
      expect(
        await db.userModerationCapability.count({
          where: { userId: reviewer.id, revokedAt: null },
        }),
      ).toBe(1);
      const before = await db.moderationAction.count();
      const decisions = await db.gammazDecision.count();
      const hideNew = () =>
        hideTopic(
          moderationRequest(
            `topics/${command.topicId}/hide`,
            session,
            randomUUID(),
            actionFor(command.reportId),
          ),
          { params: Promise.resolve({ topicId: command.topicId }) },
        );
      const rename = () =>
        renameTopic(
          moderationRequest(`topics/${command.topicId}/rename`, session, randomUUID(), {
            reason,
            title: "düzeltilen başlık",
            sourceReportId: command.reportId,
          }),
          { params: Promise.resolve({ topicId: command.topicId }) },
        );
      for (const response of [
        await decide(first.reportId, resolveKey),
        await hide(hideKey),
        await decide(next.reportId, randomUUID()),
        await hideNew(),
        ...(capability === "FORMAT_MODERATOR" ? [await rename()] : []),
      ]) {
        expect.soft(response.status).toBe(403);
        expect.soft(response.headers.get("Idempotent-Replay")).toBeNull();
        const reply = (await response.json()) as { error?: { code: string } };
        expect.soft(reply.error?.code).toBe("FORBIDDEN");
      }
      // Servis doğrudan da çağrılabilir. Eski ActorContext rolü kararı etkilememeli.
      await expect
        .soft(decideReport(db, actor, direct.reportId, "ACCEPTED", decision))
        .rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
      await expect
        .soft(setTopicVisibility(db, actor, command.topicId, true, actionFor(command.reportId)))
        .rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
      expect.soft(await db.idempotencyRecord.count()).toBe(2);
      expect.soft(await db.moderationAction.count()).toBe(before);
      expect.soft(await db.gammazDecision.count()).toBe(decisions);
      expect
        .soft(
          await db.topic.findUnique({ where: { id: command.topicId }, select: { status: true } }),
        )
        .toEqual({ status: "ACTIVE" });
      await db.user.update({ where: { id: reviewer.id }, data: { writerApproved: true } });
      await setModeratorRole(db, adminActor, reviewer.id, true, { reason });
      expect((await hide(hideKey)).headers.get("Idempotent-Replay")).toBe("true");
      expect((await decide(next.reportId, randomUUID())).status).toBe(200);
      expect((await (capability === "FORMAT_MODERATOR" ? rename() : hideNew())).status).toBe(200);
      expect((await decide(first.reportId, resolveKey)).headers.get("Idempotent-Replay")).toBe(
        "true",
      );
    },
  );

  it("rejects a stored user-action replay after the target is reactivated and promoted", async () => {
    const moderator = await createUser("replay_target_moderator", "MODERATOR");
    const target = await createUser("replay_promoted_target");
    const session = await createPersistedSession(moderator.id);
    const idempotencyKey = randomUUID();

    const first = await callSuspend(target.id, session, idempotencyKey);
    expect(first.status).toBe(200);
    expect(first.headers.get("Idempotent-Replay")).toBeNull();
    await expect(
      integrationDatabase.user.findUniqueOrThrow({ where: { id: target.id } }),
    ).resolves.toMatchObject({ role: "USER", status: "SUSPENDED" });

    await integrationDatabase.user.update({
      where: { id: target.id },
      data: { role: "MODERATOR", status: "ACTIVE" },
    });

    const replay = await callSuspend(target.id, session, idempotencyKey);
    expect(replay.status).toBe(403);
    expect(replay.headers.get("Idempotent-Replay")).toBeNull();
    await expect(replay.json()).resolves.toMatchObject({ error: { code: "FORBIDDEN" } });
    expect(await integrationDatabase.idempotencyRecord.count()).toBe(1);
    expect(await integrationDatabase.moderationAction.count()).toBe(1);
    expect(await integrationDatabase.rateLimitBucket.findFirst()).toMatchObject({ count: 2 });
  });

  it("charges every stored replay to the moderation rate bucket and eventually returns 429", async () => {
    const moderator = await createUser("replay_limited_moderator", "MODERATOR");
    await grantFormatCapability(moderator.id);
    const author = await createUser("replay_limited_author");
    const topic = await integrationDatabase.topic.create({
      data: {
        title: "Replay rate limit kontrolü",
        normalizedTitle: "replay rate limit kontrolu",
        slug: "replay-rate-limit-kontrolu",
        createdById: author.id,
      },
    });
    const session = await createPersistedSession(moderator.id);
    const idempotencyKey = randomUUID();

    expect((await callHide(topic.id, session, idempotencyKey)).status).toBe(200);
    const bucket = await integrationDatabase.rateLimitBucket.findFirstOrThrow();
    await integrationDatabase.rateLimitBucket.update({
      where: { id: bucket.id },
      data: { count: RATE_LIMIT_RULES.moderationCommand.limit - 1 },
    });

    const replay = await callHide(topic.id, session, idempotencyKey);
    expect(replay.status).toBe(200);
    expect(replay.headers.get("Idempotent-Replay")).toBe("true");

    const limited = await callHide(topic.id, session, idempotencyKey);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Idempotent-Replay")).toBeNull();
    await expect(limited.json()).resolves.toMatchObject({ error: { code: "RATE_LIMITED" } });
    expect(await integrationDatabase.rateLimitBucket.findFirst()).toMatchObject({ count: 121 });
    expect(await integrationDatabase.idempotencyRecord.count()).toBe(1);
    expect(await integrationDatabase.moderationAction.count()).toBe(1);
  });

  it("blocks stored seed visibility replay, changed-reason conflict, and new requests after admin demotion to MODERATOR", async () => {
    const admin = await createUser("seed_preflight_admin", "ADMIN");
    const session = await createPersistedSession(admin.id);
    const seedEntry = await createSeedEntryFixture(admin.id);
    const suppressKey = randomUUID();
    const restoreKey = randomUUID();
    const reason1 = "İlk seed görünürlük işlemi için yeterli gerekçe.";
    const reason2 = "Aynı anahtarla değişen gerekçe sınaması.";

    const firstSuppress = await callSeedVisibility(
      seedEntry.id,
      "suppress",
      session,
      suppressKey,
      reason1,
    );
    expect(firstSuppress.status).toBe(200);
    expect(firstSuppress.headers.get("Idempotent-Replay")).toBeNull();
    await expect(firstSuppress.json()).resolves.toMatchObject({
      data: { changed: true, suppressed: true },
    });

    const suppressReplay = await callSeedVisibility(
      seedEntry.id,
      "suppress",
      session,
      suppressKey,
      reason1,
    );
    expect(suppressReplay.status).toBe(200);
    expect(suppressReplay.headers.get("Idempotent-Replay")).toBe("true");

    const suppressConflict = await callSeedVisibility(
      seedEntry.id,
      "suppress",
      session,
      suppressKey,
      reason2,
    );
    expect(suppressConflict.status).toBe(409);
    await expect(suppressConflict.json()).resolves.toMatchObject({
      error: { code: "IDEMPOTENCY_CONFLICT" },
    });

    const firstRestore = await callSeedVisibility(
      seedEntry.id,
      "restore",
      session,
      restoreKey,
      reason1,
    );
    expect(firstRestore.status).toBe(200);
    expect(firstRestore.headers.get("Idempotent-Replay")).toBeNull();
    await expect(firstRestore.json()).resolves.toMatchObject({
      data: { changed: true, suppressed: false },
    });

    const restoreReplay = await callSeedVisibility(
      seedEntry.id,
      "restore",
      session,
      restoreKey,
      reason1,
    );
    expect(restoreReplay.status).toBe(200);
    expect(restoreReplay.headers.get("Idempotent-Replay")).toBe("true");

    const restoreConflict = await callSeedVisibility(
      seedEntry.id,
      "restore",
      session,
      restoreKey,
      reason2,
    );
    expect(restoreConflict.status).toBe(409);
    await expect(restoreConflict.json()).resolves.toMatchObject({
      error: { code: "IDEMPOTENCY_CONFLICT" },
    });

    await integrationDatabase.user.update({
      where: { id: admin.id },
      data: { role: "MODERATOR" },
    });

    for (const [action, key] of [
      ["suppress", suppressKey],
      ["restore", restoreKey],
    ] as const) {
      const fresh = await callSeedVisibility(seedEntry.id, action, session, randomUUID(), reason1);
      expect(fresh.status, `${action}:fresh`).toBe(403);
      expect(fresh.headers.get("Idempotent-Replay"), `${action}:fresh`).toBeNull();
      await expect(fresh.json()).resolves.toMatchObject({ error: { code: "FORBIDDEN" } });

      const replay = await callSeedVisibility(seedEntry.id, action, session, key, reason1);
      expect(replay.status, `${action}:replay`).toBe(403);
      expect(replay.headers.get("Idempotent-Replay"), `${action}:replay`).toBeNull();
      await expect(replay.json()).resolves.toMatchObject({ error: { code: "FORBIDDEN" } });

      const conflict = await callSeedVisibility(seedEntry.id, action, session, key, reason2);
      expect(conflict.status, `${action}:conflict`).toBe(403);
      expect(conflict.headers.get("Idempotent-Replay"), `${action}:conflict`).toBeNull();
      await expect(conflict.json()).resolves.toMatchObject({ error: { code: "FORBIDDEN" } });
    }

    expect(await integrationDatabase.idempotencyRecord.count()).toBe(2);
    expect(await integrationDatabase.moderationAction.count()).toBe(2);
    expect(
      await integrationDatabase.seedEntryVisibility.findUnique({
        where: { entryId: seedEntry.id },
        select: { suppressed: true },
      }),
    ).toEqual({ suppressed: false });

    await integrationDatabase.user.update({
      where: { id: admin.id },
      data: { role: "ADMIN" },
    });

    for (const [action, key] of [
      ["suppress", suppressKey],
      ["restore", restoreKey],
    ] as const) {
      const replay = await callSeedVisibility(seedEntry.id, action, session, key, reason1);
      expect(replay.status, `${action}:restored-replay`).toBe(200);
      expect(replay.headers.get("Idempotent-Replay"), `${action}:restored-replay`).toBe("true");

      const conflict = await callSeedVisibility(seedEntry.id, action, session, key, reason2);
      expect(conflict.status, `${action}:restored-conflict`).toBe(409);
      await expect(conflict.json()).resolves.toMatchObject({
        error: { code: "IDEMPOTENCY_CONFLICT" },
      });
    }
  });

  it("blocks stored seed visibility replay and conflict when admin becomes USER or SUSPENDED", async () => {
    const admin = await createUser("seed_preflight_status_admin", "ADMIN");
    const session = await createPersistedSession(admin.id);
    const seedEntry = await createSeedEntryFixture(admin.id);
    const suppressKey = randomUUID();
    const restoreKey = randomUUID();
    const reason1 = "İlk seed görünürlük işlemi için yeterli gerekçe.";
    const reason2 = "Aynı anahtarla değişen gerekçe sınaması.";

    expect(
      (await callSeedVisibility(seedEntry.id, "suppress", session, suppressKey, reason1)).status,
    ).toBe(200);
    expect(
      (await callSeedVisibility(seedEntry.id, "restore", session, restoreKey, reason1)).status,
    ).toBe(200);

    await integrationDatabase.user.update({
      where: { id: admin.id },
      data: { role: "USER", status: "ACTIVE" },
    });

    for (const [action, key] of [
      ["suppress", suppressKey],
      ["restore", restoreKey],
    ] as const) {
      for (const reason of [reason1, reason2]) {
        const res = await callSeedVisibility(seedEntry.id, action, session, key, reason);
        expect(res.status, `USER:${action}`).toBe(403);
        expect(res.headers.get("Idempotent-Replay"), `USER:${action}`).toBeNull();
        await expect(res.json()).resolves.toMatchObject({ error: { code: "FORBIDDEN" } });
      }
    }

    await integrationDatabase.user.update({
      where: { id: admin.id },
      data: { role: "ADMIN", status: "SUSPENDED" },
    });

    for (const [action, key] of [
      ["suppress", suppressKey],
      ["restore", restoreKey],
    ] as const) {
      for (const reason of [reason1, reason2]) {
        const res = await callSeedVisibility(seedEntry.id, action, session, key, reason);
        expect(res.status, `SUSPENDED:${action}`).toBe(403);
        expect(res.headers.get("Idempotent-Replay"), `SUSPENDED:${action}`).toBeNull();
        await expect(res.json()).resolves.toMatchObject({ error: { code: "ACCOUNT_SUSPENDED" } });
      }
    }

    expect(await integrationDatabase.idempotencyRecord.count()).toBe(2);
    expect(await integrationDatabase.moderationAction.count()).toBe(2);
  });
});
