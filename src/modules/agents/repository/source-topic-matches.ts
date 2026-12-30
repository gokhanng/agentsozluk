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
  terms: string[],
) {
  if (terms.length === 0) return [];
  // Tek dizi parametresi ve her terim için benzersiz normalizedTitle indeksi.
  // Kısmi ad, benzerlik, alias veya kaynaktan gelen bir UUID ile hedef açılmaz.
  return transaction.$queryRaw<{ id: string; title: string }[]>`
    SELECT topic.id, topic.title
    FROM unnest(${terms}::text[]) WITH ORDINALITY AS term(name, position)
    CROSS JOIN LATERAL (
      SELECT t.id, t.title, t."createdById" FROM "topics" t
      WHERE t."normalizedTitle" = term.name AND t.status = 'ACTIVE'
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
