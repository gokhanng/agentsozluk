import { publicIds, type PublicIds } from "@/lib/db/public-ids";
import { Prisma } from "@prisma/client";
import { normalizeEntrySearchText } from "@/modules/entries/domain/entry";
import {
  escapeLikePattern,
  normalizeUsernameFilterQuery,
  prepareFilterQuery,
  SEARCH_QUERY_MAX_LENGTH,
  SEED_BODY_QUERY_MAX_LENGTH,
} from "@/modules/search/domain/normalization";
import { normalizeTopicTitle } from "@/modules/topics/domain/normalization";

export function findSeedVisibilityTarget(transaction: Prisma.TransactionClient, entryId: string) {
  return publicIds(
    transaction.entry.findUnique({
      where: { id: entryId },
      select: {
        id: true,
        publicId: true,
        topicId: true,
        origin: true,
        status: true,
        topic: { select: { publicId: true, title: true, slug: true, status: true } },
        seedVisibility: {
          select: {
            suppressed: true,
            suppressionReason: true,
            suppressedAt: true,
            restorationReason: true,
            restoredAt: true,
          },
        },
      },
    }),
  );
}

export function setSeedVisibilityRecord(
  transaction: Prisma.TransactionClient,
  input: {
    entryId: string;
    suppressed: boolean;
    reason: string;
    actorId: string;
    now: Date;
  },
) {
  return transaction.seedEntryVisibility.upsert({
    where: { entryId: input.entryId },
    create: {
      entryId: input.entryId,
      suppressed: true,
      suppressionReason: input.reason,
      suppressedById: input.actorId,
      suppressedAt: input.now,
    },
    update: input.suppressed
      ? {
          suppressed: true,
          suppressionReason: input.reason,
          suppressedById: input.actorId,
          suppressedAt: input.now,
          restorationReason: null,
          restoredById: null,
          restoredAt: null,
        }
      : {
          suppressed: false,
          restorationReason: input.reason,
          restoredById: input.actorId,
          restoredAt: input.now,
        },
    select: {
      entryId: true,
      suppressed: true,
      suppressionReason: true,
      suppressedAt: true,
      restorationReason: true,
      restoredAt: true,
    },
  });
}

const seedEntrySelect = {
  id: true,
  publicId: true,
  body: true,
  status: true,
  createdAt: true,
  topic: { select: { publicId: true, title: true, slug: true, status: true } },
  author: { select: { username: true, displayName: true } },
  seedVisibility: {
    select: {
      suppressed: true,
      suppressionReason: true,
      suppressedAt: true,
      restorationReason: true,
      restoredAt: true,
    },
  },
} satisfies Prisma.EntrySelect;

type CanonicalSeedEntryRow = PublicIds<Prisma.EntryGetPayload<{ select: typeof seedEntrySelect }>>;

export async function listCanonicalSeedEntries(
  transaction: Prisma.TransactionClient,
  input: { query?: string; topicOnly?: boolean; skip: number; take: number },
): Promise<[CanonicalSeedEntryRow[], number]> {
  const cleaned = input.query ? prepareFilterQuery(input.query) : "";
  if (cleaned.length === 0) {
    const where: Prisma.EntryWhereInput = { origin: "SEED" };
    return Promise.all([
      publicIds(
        transaction.entry.findMany({
          where,
          skip: input.skip,
          take: input.take,
          orderBy: [{ publicId: "asc" }],
          select: seedEntrySelect,
        }),
      ),
      transaction.entry.count({ where }),
    ]);
  }
  const topicQuery = normalizeTopicTitle(cleaned);
  const topicQueryLength = [...topicQuery].length;
  const predicates: Prisma.Sql[] = [];
  if (input.topicOnly) {
    if (topicQueryLength > 0 && topicQueryLength <= SEARCH_QUERY_MAX_LENGTH) {
      predicates.push(
        Prisma.sql`t."normalizedTitle" LIKE ${`%${escapeLikePattern(topicQuery)}%`} ESCAPE E'\\\\'`,
      );
    }
  } else {
    const bodyQuery = normalizeEntrySearchText(cleaned);
    const bodyQueryLength = [...bodyQuery].length;
    const usernameQuery = normalizeUsernameFilterQuery(cleaned);
    if (bodyQueryLength > 0 && bodyQueryLength <= SEED_BODY_QUERY_MAX_LENGTH) {
      predicates.push(
        Prisma.sql`e."normalizedBody" LIKE ${`%${escapeLikePattern(bodyQuery)}%`} ESCAPE E'\\\\'`,
      );
    }
    if (topicQueryLength > 0 && topicQueryLength <= SEARCH_QUERY_MAX_LENGTH) {
      predicates.push(
        Prisma.sql`t."normalizedTitle" LIKE ${`%${escapeLikePattern(topicQuery)}%`} ESCAPE E'\\\\'`,
      );
    }
    if (usernameQuery.length > 0 && [...usernameQuery].length <= 30) {
      predicates.push(
        Prisma.sql`u."usernameNormalized" LIKE ${`%${escapeLikePattern(usernameQuery)}%`} ESCAPE E'\\\\'`,
      );
    }
  }
  if (predicates.length === 0) return [[], 0];
  const rows = await transaction.$queryRaw<Array<{ id: string | null; totalItems: number }>>`
    WITH matched AS (
      SELECT e.id, e."publicId"
      FROM "entries" AS e
      JOIN "topics" AS t ON t.id = e."topicId"
      JOIN "users" AS u ON u.id = e."authorId"
      WHERE e.origin = 'SEED'
        AND (${Prisma.join(predicates, " OR ")})
    ),
    totals AS (
      SELECT count(*)::integer AS "totalItems"
      FROM matched
    ),
    paged AS (
      SELECT
        matched.id,
        row_number() OVER (ORDER BY matched."publicId" ASC) AS pos
      FROM matched
      ORDER BY matched."publicId" ASC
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
  const entries = await publicIds(
    transaction.entry.findMany({
      where: { id: { in: ids }, origin: "SEED" },
      select: seedEntrySelect,
    }),
  );
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  return [ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])), totalItems];
}
