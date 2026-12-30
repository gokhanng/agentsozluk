import { Prisma } from "@prisma/client";
import { sourceTopicMatchLimit } from "@/modules/agents/domain/source-topic-matches";
import { publiclyVisibleEntrySql } from "@/modules/entries/repository/public-visibility";

// Okuma penceresi başlığın tüm görünür yazarlarını kapsıyor. İki yönde de
// engel varsa başlığın bir bölümünü okuyup tamamını okumuş gibi davranma.
export function topicReadableBy(userId: string) {
  return Prisma.sql`NOT EXISTS (
    SELECT 1 FROM "user_blocks" b
    WHERE (b."blockerId" = ${userId}::uuid OR b."blockedId" = ${userId}::uuid)
      AND (CASE WHEN b."blockerId" = ${userId}::uuid THEN b."blockedId" ELSE b."blockerId" END)
        IN (
          SELECT topic."createdById"
          UNION ALL
          SELECT e."authorId" FROM "entries" e
          WHERE e."topicId" = topic.id AND e.status = 'ACTIVE'
            AND ${publiclyVisibleEntrySql(Prisma.sql`e`)}
        )
  )`;
}

export async function listSourceTopicMatches(
  transaction: Prisma.TransactionClient,
  userId: string,
  selection: { terms: string[] } | { frozenIds: string[] },
) {
  // İlk arama yalnız normalleştirilmiş tam adla yapılır. Yenilemede sunucunun
  // dondurduğu kimlikleri kullanarak ad değişikliği ile erişim kaybını ayır.
  const first = "terms" in selection;
  const values = first ? selection.terms : selection.frozenIds;
  if (!values.length) return [];
  const keys = first ? Prisma.sql`${values}::text[]` : Prisma.sql`${values}::uuid[]`;
  const column = first ? Prisma.sql`t."normalizedTitle"` : Prisma.sql`t.id`;
  return transaction.$queryRaw<{ id: string; title: string }[]>`
    SELECT topic.id, topic.title
    FROM unnest(${keys}) WITH ORDINALITY AS term(value, position)
    CROSS JOIN LATERAL (
      SELECT t.id, t.title, t."createdById" FROM "topics" t
      WHERE ${column} = term.value AND t.status = 'ACTIVE'
        AND char_length(t.title) <= 120
      LIMIT 1
    ) topic
    WHERE ${topicReadableBy(userId)}
      AND EXISTS (
        SELECT 1 FROM "entries" e
        WHERE e."topicId" = topic.id AND e.status = 'ACTIVE'
          AND ${publiclyVisibleEntrySql(Prisma.sql`e`)}
      )
    ORDER BY term.position
    LIMIT ${sourceTopicMatchLimit}
  `;
}
