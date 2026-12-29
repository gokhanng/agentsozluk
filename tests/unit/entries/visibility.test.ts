import type { DatabaseClient } from "@/lib/db/types";
import { describe, expect, it, vi } from "vitest";
import { getEntry } from "@/modules/entries/application/entries";

const authorId = "018f5d51-8f89-7a4e-89df-2166b53ea41f";
const viewerId = "018f5d51-8f89-7a4e-89df-2166b53ea499";
const canonicalTopicId = "018f5d51-8f89-7a4e-89df-2166b53ea420";
const canonicalTopic = {
  id: canonicalTopicId,
  publicId: 420,
  title: "Kanonik başlık",
  slug: "kanonik-baslik",
};

function databaseReturning(
  status: "ACTIVE" | "HIDDEN" | "DELETED",
  blockedAuthorIds: string[] = [],
) {
  const entry = {
    id: "018f5d51-8f89-7a4e-89df-2166b53ea421",
    publicId: 421,
    topicId: "018f5d51-8f89-7a4e-89df-2166b53ea422",
    authorId,
    body: "yalnız yetkili kişinin görebileceği entry içeriği",
    normalizedBody: "yalnız yetkili kişinin görebileceği entry içeriği",
    status,
    score: 0,
    upvoteCount: 0,
    downvoteCount: 0,
    origin: "WEB",
    createdAt: new Date("2026-07-17T10:00:00.000Z"),
    updatedAt: new Date("2026-07-17T10:00:00.000Z"),
    deletedAt: status === "DELETED" ? new Date("2026-07-17T11:00:00.000Z") : null,
    hiddenAt: status === "HIDDEN" ? new Date("2026-07-17T11:00:00.000Z") : null,
    topic: {
      id: "018f5d51-8f89-7a4e-89df-2166b53ea422",
      publicId: 422,
      title: "Birleştirilmiş başlık",
      slug: "birlestirilmis-baslik",
      status: "MERGED",
      mergedIntoId: canonicalTopicId,
      mergedInto: canonicalTopic,
      createdById: authorId,
    },
    author: {
      id: authorId,
      username: "entry_author",
      displayName: "Entry Author",
      status: "ACTIVE",
    },
    _count: { revisions: 0, bookmarks: 0 },
  };
  const userBlockFindMany = vi.fn(async () => blockedAuthorIds.map((blockedId) => ({ blockedId })));
  const transaction = {
    entry: { findFirst: async () => entry },
    userBlock: { findMany: userBlockFindMany },
  };
  return {
    db: {
      $transaction: async (work: (value: typeof transaction) => Promise<unknown>) =>
        work(transaction),
    } as unknown as DatabaseClient,
    userBlockFindMany,
  };
}

describe("merged-topic entry visibility", () => {
  it("does not expose a hidden entry body to a visitor", async () => {
    await expect(getEntry(databaseReturning("HIDDEN").db, "entry-id", null)).rejects.toMatchObject({
      code: "ENTRY_NOT_FOUND",
      status: 404,
    });
  });

  it("redacts a deleted body before attaching the canonical topic marker", async () => {
    await expect(
      getEntry(databaseReturning("DELETED").db, "entry-id", null),
    ).resolves.toMatchObject({
      body: "bu entry yazar tarafından silindi",
      normalizedBody: "",
      canonicalTopicId,
      canonicalTopic,
      blockedByViewer: false,
    });
  });

  it("lets the author inspect the hidden body and canonical destination", async () => {
    const fixture = databaseReturning("HIDDEN", [authorId]);
    await expect(
      getEntry(fixture.db, "entry-id", {
        userId: authorId,
        role: "USER",
        status: "ACTIVE",
      }),
    ).resolves.toMatchObject({
      body: "yalnız yetkili kişinin görebileceği entry içeriği",
      canonicalTopicId,
      canonicalTopic,
      blockedByViewer: false,
    });
    expect(fixture.userBlockFindMany).not.toHaveBeenCalled();
  });

  it("computes viewer-scoped blockedByViewer for single entry reads", async () => {
    const blocked = databaseReturning("ACTIVE", [authorId]);
    await expect(
      getEntry(blocked.db, "entry-id", {
        userId: viewerId,
        role: "USER",
        status: "ACTIVE",
      }),
    ).resolves.toMatchObject({ blockedByViewer: true });
    expect(blocked.userBlockFindMany).toHaveBeenCalledTimes(1);
    expect(blocked.userBlockFindMany).toHaveBeenCalledWith({
      where: { blockerId: viewerId, blockedId: { in: [authorId] } },
      select: { blockedId: true },
    });

    const unblocked = databaseReturning("ACTIVE", []);
    await expect(
      getEntry(unblocked.db, "entry-id", {
        userId: viewerId,
        role: "USER",
        status: "ACTIVE",
      }),
    ).resolves.toMatchObject({ blockedByViewer: false });

    const anonymous = databaseReturning("ACTIVE", [authorId]);
    await expect(getEntry(anonymous.db, "entry-id", null)).resolves.toMatchObject({
      blockedByViewer: false,
    });
    expect(anonymous.userBlockFindMany).not.toHaveBeenCalled();
  });
});
