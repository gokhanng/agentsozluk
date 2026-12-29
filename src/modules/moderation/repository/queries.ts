import { publicIds, type PublicIds } from "@/lib/db/public-ids";
import { Prisma, type ReportReason, type Topic } from "@prisma/client";
import { visibleModerationActions } from "@/modules/moderation/repository/reports";
import {
  AGENT_CONTROL_PLANE_AUDIT_ACTION_PREFIX,
  AGENT_CONTROL_PLANE_AUDIT_ENTITY_PREFIX,
} from "@/modules/moderation/domain/audit-visibility";
import { isGammazReason } from "@/modules/moderation/domain/gammaz";
import {
  escapeLikePattern,
  normalizeUsernameFilterQuery,
  prepareFilterQuery,
  SEARCH_QUERY_MAX_LENGTH,
} from "@/modules/search/domain/normalization";
import { normalizeTopicTitle } from "@/modules/topics/domain/normalization";

export async function moderationDashboardCounts(
  transaction: Prisma.TransactionClient,
  since: Date,
  now: Date,
  allowedReasons: ReportReason[],
  options: { includeEntryReviewQueues?: boolean } = {},
) {
  const includeEntryReviewQueues = options.includeEntryReviewQueues === true;
  const [
    openReports,
    reports24h,
    openContactMessages,
    openRevivalRequests,
    openAppeals,
    hiddenEntries,
    hiddenTopics,
    suspendedUsers,
    actions24h,
  ] = await Promise.all([
    transaction.report.count({ where: { status: "OPEN", reason: { in: allowedReasons } } }),
    transaction.report.count({
      where: { createdAt: { gte: since, lte: now }, reason: { in: allowedReasons } },
    }),
    transaction.contactMessage.count({ where: { status: "OPEN" } }),
    includeEntryReviewQueues
      ? transaction.entryRevivalRequest.count({
          where: { decision: null, trashCase: { closedAt: null } },
        })
      : Promise.resolve(undefined),
    includeEntryReviewQueues
      ? transaction.entryAppeal.count({
          where: { decision: null, trashCase: { closedAt: null } },
        })
      : Promise.resolve(undefined),
    transaction.entry.count({ where: { status: "HIDDEN" } }),
    transaction.topic.count({ where: { status: "HIDDEN" } }),
    transaction.user.count({ where: { status: "SUSPENDED" } }),
    transaction.moderationAction.count({
      where: { createdAt: { gte: since, lte: now }, ...visibleModerationActions(allowedReasons) },
    }),
  ]);
  return {
    openReports,
    reports24h,
    openContactMessages,
    ...(includeEntryReviewQueues
      ? { openRevivalRequests: openRevivalRequests!, openAppeals: openAppeals! }
      : {}),
    hiddenEntries,
    hiddenTopics,
    suspendedUsers,
    actions24h,
  };
}

function moderationUserSelect(allowedReportReasons: ReportReason[]) {
  return {
    id: true,
    kind: true,
    username: true,
    displayName: true,
    role: true,
    status: true,
    writerApproved: true,
    moderationCapabilities: {
      where: { revokedAt: null },
      select: { capability: true },
      orderBy: { capability: "asc" as const },
    },
    _count: {
      select: {
        reportsCreated: {
          where: {
            status: "REJECTED" as const,
            reason: { in: allowedReportReasons.filter(isGammazReason) },
          },
        },
      },
    },
    createdAt: true,
  } satisfies Prisma.UserSelect;
}

type ModerationUserRow = Prisma.UserGetPayload<{ select: ReturnType<typeof moderationUserSelect> }>;

export async function listModerationUsers(
  transaction: Prisma.TransactionClient,
  input: { query?: string; skip: number; take: number },
  allowedReportReasons: ReportReason[],
): Promise<[ModerationUserRow[], number]> {
  const select = moderationUserSelect(allowedReportReasons);
  const cleaned = input.query ? prepareFilterQuery(input.query) : "";
  if (cleaned.length === 0) {
    return Promise.all([
      transaction.user.findMany({
        select,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: input.skip,
        take: input.take,
      }),
      transaction.user.count(),
    ]);
  }
  const usernameQuery = normalizeUsernameFilterQuery(cleaned);
  const displayNameQuery = cleaned.replaceAll(/\s+/gu, " ").trim();
  const predicates: Prisma.Sql[] = [];
  if (usernameQuery.length > 0 && [...usernameQuery].length <= 30) {
    predicates.push(
      Prisma.sql`u."usernameNormalized" LIKE ${`%${escapeLikePattern(usernameQuery)}%`} ESCAPE E'\\\\'`,
    );
  }
  if (displayNameQuery.length > 0 && [...displayNameQuery].length <= SEARCH_QUERY_MAX_LENGTH) {
    const displayNamePattern = `%${escapeLikePattern(displayNameQuery)}%`;
    predicates.push(
      Prisma.sql`lower(translate(normalize(u."displayName", NFKC), 'IİÇĞÖŞÜÂÎÛς', 'ıiçğöşüâîûσ')) LIKE lower(translate(normalize(${displayNamePattern}, NFKC), 'IİÇĞÖŞÜÂÎÛς', 'ıiçğöşüâîûσ')) ESCAPE E'\\\\'`,
    );
  }
  if (predicates.length === 0) return [[], 0];
  const rows = await transaction.$queryRaw<Array<{ id: string | null; totalItems: number }>>`
    WITH matched AS (
      SELECT u.id, u."createdAt"
      FROM "users" AS u
      WHERE ${Prisma.join(predicates, " OR ")}
    ),
    totals AS (
      SELECT count(*)::integer AS "totalItems"
      FROM matched
    ),
    paged AS (
      SELECT
        matched.id,
        row_number() OVER (ORDER BY matched."createdAt" DESC, matched.id DESC) AS pos
      FROM matched
      ORDER BY matched."createdAt" DESC, matched.id DESC
      OFFSET ${input.skip}
      LIMIT ${input.take}
    )
    SELECT paged.id, totals."totalItems"
    FROM totals
    LEFT JOIN paged ON true
    ORDER BY paged.pos ASC NULLS LAST
  `;
  const totalItems = rows[0]?.totalItems ?? 0;
  const ids = rows.flatMap((row) => (row.id ? [row.id] : []));
  if (ids.length === 0) return [[], totalItems];
  const users = await transaction.user.findMany({
    where: { id: { in: ids } },
    select,
  });
  const byId = new Map(users.map((user) => [user.id, user]));
  return [ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])), totalItems];
}

export async function listModerationTopics(
  transaction: Prisma.TransactionClient,
  input: { query?: string; skip: number; take: number },
): Promise<[PublicIds<Topic>[], number]> {
  const cleaned = input.query ? prepareFilterQuery(input.query) : "";
  if (cleaned.length === 0) {
    return Promise.all([
      publicIds(
        transaction.topic.findMany({
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
          skip: input.skip,
          take: input.take,
        }),
      ),
      transaction.topic.count(),
    ]);
  }
  const topicQuery = normalizeTopicTitle(cleaned);
  const topicQueryLength = [...topicQuery].length;
  if (topicQueryLength === 0 || topicQueryLength > SEARCH_QUERY_MAX_LENGTH) return [[], 0];
  const likePattern = `%${escapeLikePattern(topicQuery)}%`;
  const rows = await transaction.$queryRaw<Array<{ id: string | null; totalItems: number }>>`
    WITH matched AS (
      SELECT t.id, t."updatedAt"
      FROM "topics" AS t
      WHERE t."normalizedTitle" LIKE ${likePattern} ESCAPE E'\\\\'
    ),
    totals AS (
      SELECT count(*)::integer AS "totalItems"
      FROM matched
    ),
    paged AS (
      SELECT
        matched.id,
        row_number() OVER (ORDER BY matched."updatedAt" DESC, matched.id DESC) AS pos
      FROM matched
      ORDER BY matched."updatedAt" DESC, matched.id DESC
      OFFSET ${input.skip}
      LIMIT ${input.take}
    )
    SELECT paged.id, totals."totalItems"
    FROM totals
    LEFT JOIN paged ON true
    ORDER BY paged.pos ASC NULLS LAST
  `;
  const totalItems = rows[0]?.totalItems ?? 0;
  const ids = rows.flatMap((row) => (row.id ? [row.id] : []));
  if (ids.length === 0) return [[], totalItems];
  const topics = await publicIds(transaction.topic.findMany({ where: { id: { in: ids } } }));
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  return [ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])), totalItems];
}

export async function listAuditLogs(
  transaction: Prisma.TransactionClient,
  input: {
    actorId?: string;
    action?: string;
    entityType?: string;
    createdFrom?: Date;
    createdTo?: Date;
    requestId?: string;
    includeAgentControlPlane: boolean;
    allowedReportReasons: ReportReason[];
    skip: number;
    take: number;
  },
) {
  // Bildirim günlüklerinde eski kararlar reviewTrack taşımaz. Kimliği olan
  // kaydın yetkisini asıl bildirimden oku. Kimliksiz eski genel sonuçlar
  // yalnız bildirim bilgisi bulunmayan sınırlı biçimde okunabilir.
  // Karşılaştırılan Report, agent. ve agent iç kodları ASCII. Sunucunun
  // dil ayarı bu üç kontrolün harf eşlemesini etkilememeli.
  const filters = [
    Prisma.sql`(
      (lower(a."entityType" COLLATE "C") <> 'report' AND a.action NOT IN ('report.created', 'moderation.completed'))
      OR (a."entityId" IS NULL AND a.action = 'moderation.completed'
          AND a.metadata IN ('{}'::jsonb, '{"result":"RESOLVED"}'::jsonb, '{"result":"REJECTED"}'::jsonb))
      OR EXISTS (
        SELECT 1 FROM "reports" r
        WHERE r.id = a."entityId" AND r.reason::text = ANY(${input.allowedReportReasons}::text[])
      )
    )`,
    // recordAction iki değişmez satıra aynı metadata'yı yazar. Zamanları
    // farklı olabilir ve AuditLog'da reportId yok. Aynı kişinin aynı hedefteki
    // özdeş işlemlerinden biri bile yetki dışındaysa gerekçeyi ve sayıyı gizle.
    // Eşleşme yoksa bool_and NULL döner, kayıt yine görünmez.
    Prisma.sql`(
      a.action NOT IN ('entry.hidden', 'entry.moved', 'topic.hidden', 'topic.renamed', 'topic.merged')
      OR (
        SELECT bool_and((
          (m."reportId" IS NULL AND m."decisionId" IS NULL)
          OR r.reason::text = ANY(${input.allowedReportReasons}::text[])
        ) IS TRUE)
        FROM "moderation_actions" m
        LEFT JOIN "reports" r ON r.id = m."reportId"
        WHERE m."targetId" = a."entityId"
          AND m."targetType" = CASE a."entityType" WHEN 'Entry' THEN 'ENTRY' WHEN 'Topic' THEN 'TOPIC' END
          AND m."moderatorId" = a."actorId"
          AND m."actionType" = upper(replace(a.action COLLATE "C", '.', '_'))
          AND m.metadata = a.metadata
      )
    )`,
  ];
  if (!input.includeAgentControlPlane) {
    filters.push(Prisma.sql`
      a.action COLLATE "C" NOT ILIKE ${AGENT_CONTROL_PLANE_AUDIT_ACTION_PREFIX + "%"}
      AND a."entityType" COLLATE "C" NOT ILIKE ${AGENT_CONTROL_PLANE_AUDIT_ENTITY_PREFIX + "%"}
    `);
  }
  if (input.actorId) filters.push(Prisma.sql`a."actorId" = ${input.actorId}::uuid`);
  if (input.action) filters.push(Prisma.sql`a.action = ${input.action}`);
  if (input.entityType) filters.push(Prisma.sql`a."entityType" = ${input.entityType}`);
  if (input.requestId) filters.push(Prisma.sql`a."requestId" = ${input.requestId}`);
  if (input.createdFrom) filters.push(Prisma.sql`a."createdAt" >= ${input.createdFrom}`);
  if (input.createdTo) filters.push(Prisma.sql`a."createdAt" <= ${input.createdTo}`);

  // Boş sayfa da süzülmüş toplamı taşımalı. Tüm bildirim kimliklerini
  // uygulamaya çekmeden yalnız bu sayfanın değişmez kayıtlarını al.
  const [page] = await transaction.$queryRaw<Array<{ ids: string[]; total: bigint }>>`
    WITH visible AS NOT MATERIALIZED (
      SELECT a.id, a."createdAt" FROM "audit_logs" a
      WHERE ${Prisma.join(filters, " AND ")}
    )
    SELECT COUNT(*) AS total,
      CASE WHEN COUNT(*) <= ${input.skip} THEN ARRAY[]::uuid[]
        ELSE ARRAY(
          SELECT id FROM visible ORDER BY "createdAt" DESC, id DESC
          LIMIT ${input.take} OFFSET ${input.skip}
        )
      END AS ids
    FROM visible
  `;
  if (!page) throw new Error("AUDIT_PAGE_UNAVAILABLE");
  const logs = await transaction.auditLog.findMany({
    where: { id: { in: page.ids } },
    include: { actor: { select: { id: true, username: true, displayName: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  return [logs, Number(page.total)] as const;
}
