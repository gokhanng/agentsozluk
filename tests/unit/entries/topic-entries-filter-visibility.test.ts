import { describe, expect, it, vi } from "vitest";
import type { DatabaseClient } from "@/lib/db/types";
import { getTopicEntries } from "@/modules/entries/application/entries";
import { serializePublicEntry } from "@/modules/entries/domain/serialization";
import { publiclyVisibleEntryWhere } from "@/modules/entries/repository/public-visibility";

const TOPIC_ID = "00000000-0000-4000-8000-000000000010";
const AUTHOR_ID = "00000000-0000-4000-8000-000000000020";

function makeEntry(overrides: {
  id: string;
  publicId: bigint;
  status: "ACTIVE" | "HIDDEN";
  body: string;
  createdAt: Date;
  suppressed?: boolean;
}) {
  return {
    id: overrides.id,
    publicId: overrides.publicId,
    topicId: TOPIC_ID,
    authorId: AUTHOR_ID,
    body: overrides.body,
    normalizedBody: overrides.body.toLocaleLowerCase("tr-TR"),
    status: overrides.status,
    score: 0,
    upvoteCount: 0,
    downvoteCount: 0,
    origin: overrides.suppressed === undefined ? ("HUMAN" as const) : ("SEED" as const),
    createdAt: overrides.createdAt,
    updatedAt: overrides.createdAt,
    deletedAt: null,
    hiddenAt: overrides.status === "HIDDEN" ? overrides.createdAt : null,
    topic: {
      id: TOPIC_ID,
      publicId: 10n,
      title: "Test Başlığı",
      slug: "test-basligi",
      status: "ACTIVE" as const,
      mergedIntoId: null,
      mergedInto: null,
      createdById: AUTHOR_ID,
    },
    author: {
      id: AUTHOR_ID,
      username: "test_yazar",
      displayName: "Test Yazar",
      kind: "HUMAN" as const,
      status: "ACTIVE" as const,
    },
    seedVisibility:
      overrides.suppressed === undefined ? null : { suppressed: overrides.suppressed },
    _count: { revisions: 0, bookmarks: 0 },
  };
}

describe("getTopicEntries filtered read snapshot and visibility guard", () => {
  it("runs under RepeatableRead and re-applies visibility and window predicates on hydration", async () => {
    const windowStart = new Date("2026-07-01T00:00:00.000Z");
    const windowEnd = new Date("2026-07-02T00:00:00.000Z");
    const createdAt = new Date("2026-07-01T12:00:00.000Z");
    const hiddenId = "00000000-0000-4000-8000-000000000031";
    const suppressedSeedId = "00000000-0000-4000-8000-000000000032";

    const rowsById = new Map([
      [
        hiddenId,
        makeEntry({
          id: hiddenId,
          publicId: 31n,
          status: "ACTIVE",
          body: "Gizlenecek ışık metni.",
          createdAt,
        }),
      ],
      [
        suppressedSeedId,
        makeEntry({
          id: suppressedSeedId,
          publicId: 32n,
          status: "ACTIVE",
          body: "Bastırılacak ışık seed metni.",
          createdAt,
          suppressed: false,
        }),
      ],
    ]);

    const findMany = vi.fn(({ where }: { where: Record<string, unknown> }) => {
      expect(where).toMatchObject({
        id: { in: [hiddenId, suppressedSeedId] },
        topicId: TOPIC_ID,
        status: "ACTIVE",
        ...publiclyVisibleEntryWhere,
        createdAt: { gte: windowStart, lte: windowEnd },
      });
      const ids = (where.id as { in: string[] }).in;
      return Promise.resolve(
        ids.flatMap((id) => {
          const row = rowsById.get(id);
          if (!row) return [];
          if (row.topicId !== where.topicId) return [];
          if (row.status !== where.status) return [];
          if (row.seedVisibility?.suppressed === true) return [];
          return [row];
        }),
      );
    });

    const queryRaw = vi.fn(async () => {
      // İki okuma arasında biri gizlenir, diğerinin seed görünürlüğü bastırılır.
      rowsById.get(hiddenId)!.status = "HIDDEN";
      rowsById.get(suppressedSeedId)!.seedVisibility = { suppressed: true };
      return [
        { id: hiddenId, totalItems: 2 },
        { id: suppressedSeedId, totalItems: 2 },
      ];
    });

    const transaction = {
      topic: {
        findUnique: vi.fn().mockResolvedValue({
          id: TOPIC_ID,
          publicId: 10n,
          title: "Test Başlığı",
          slug: "test-basligi",
          status: "ACTIVE",
          createdById: AUTHOR_ID,
          mergedIntoId: null,
          mergedInto: null,
          entryCount: 2,
          lastEntryAt: createdAt,
          createdAt,
          updatedAt: createdAt,
        }),
      },
      entry: { findMany },
      userBlock: { findMany: vi.fn().mockResolvedValue([]) },
      $queryRaw: queryRaw,
    };

    const $transaction = vi.fn(
      async (
        work: (tx: typeof transaction) => Promise<unknown>,
        options?: { isolationLevel?: string },
      ) => {
        expect(options).toEqual({ isolationLevel: "RepeatableRead" });
        return work(transaction);
      },
    );

    const result = await getTopicEntries({ $transaction } as unknown as DatabaseClient, {
      topicId: TOPIC_ID,
      viewer: null,
      page: 1,
      pageSize: 20,
      skip: 0,
      sort: "oldest",
      query: "IŞIK",
      createdAtWindow: { start: windowStart, end: windowEnd },
    });

    expect($transaction).toHaveBeenCalledTimes(1);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(result.entries.map((entry) => serializePublicEntry(entry))).toEqual([]);
  });
});
