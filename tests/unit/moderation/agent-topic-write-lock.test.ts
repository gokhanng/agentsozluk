import type { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { resolveCanonicalTopicForMergedWriteLock } from "@/modules/moderation/repository/agent-content";

interface FakeTopic {
  id: string;
  publicId: bigint;
  title: string;
  slug: string;
  status: "ACTIVE" | "HIDDEN" | "MERGED";
  mergedIntoId: string | null;
}

function fakeTransaction(topics: FakeTopic[]) {
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  return {
    topic: {
      findUnique: async ({ where }: { where: { id: string } }) => byId.get(where.id) ?? null,
    },
  } as unknown as Prisma.TransactionClient;
}

function topic(
  id: string,
  publicId: number,
  status: FakeTopic["status"],
  mergedIntoId: string | null,
): FakeTopic {
  return {
    id,
    publicId: BigInt(publicId),
    title: `Başlık ${publicId}`,
    slug: `baslik-${publicId}`,
    status,
    mergedIntoId,
  };
}

describe("resolveCanonicalTopicForMergedWriteLock", () => {
  it("tek adımlı A -> B (ACTIVE) birleşmesinde B hedefini çözer", async () => {
    const a = topic(
      "00000000-0000-4000-8000-000000000001",
      1,
      "MERGED",
      "00000000-0000-4000-8000-000000000002",
    );
    const b = topic("00000000-0000-4000-8000-000000000002", 2, "ACTIVE", null);
    await expect(
      resolveCanonicalTopicForMergedWriteLock(fakeTransaction([a, b]), a),
    ).resolves.toEqual({
      id: b.id,
      publicId: 2,
      title: b.title,
      slug: b.slug,
    });
  });

  it("tek adımlı A -> B (HIDDEN) birleşmesinde B hedefini çözer", async () => {
    const a = topic(
      "00000000-0000-4000-8000-000000000001",
      1,
      "MERGED",
      "00000000-0000-4000-8000-000000000002",
    );
    const b = topic("00000000-0000-4000-8000-000000000002", 2, "HIDDEN", null);
    await expect(
      resolveCanonicalTopicForMergedWriteLock(fakeTransaction([a, b]), a),
    ).resolves.toEqual({
      id: b.id,
      publicId: 2,
      title: b.title,
      slug: b.slug,
    });
  });

  it("iki adımlı A -> B (MERGED) -> C (ACTIVE) zincirinde C hedefini çözer", async () => {
    const a = topic(
      "00000000-0000-4000-8000-000000000001",
      1,
      "MERGED",
      "00000000-0000-4000-8000-000000000002",
    );
    const b = topic(
      "00000000-0000-4000-8000-000000000002",
      2,
      "MERGED",
      "00000000-0000-4000-8000-000000000003",
    );
    const c = topic("00000000-0000-4000-8000-000000000003", 3, "ACTIVE", null);
    await expect(
      resolveCanonicalTopicForMergedWriteLock(fakeTransaction([a, b, c]), a),
    ).resolves.toEqual({
      id: c.id,
      publicId: 3,
      title: c.title,
      slug: c.slug,
    });
  });

  it("eksik mergedIntoId olduğunda null döner", async () => {
    const a = topic("00000000-0000-4000-8000-000000000001", 1, "MERGED", null);
    await expect(
      resolveCanonicalTopicForMergedWriteLock(fakeTransaction([a]), a),
    ).resolves.toBeNull();
  });

  it("kayıp hedef kaydında null döner", async () => {
    const a = topic(
      "00000000-0000-4000-8000-000000000001",
      1,
      "MERGED",
      "00000000-0000-4000-8000-000000000099",
    );
    await expect(
      resolveCanonicalTopicForMergedWriteLock(fakeTransaction([a]), a),
    ).resolves.toBeNull();
  });

  it("kendine döngüde (A -> A) null döner", async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const a = topic(id, 1, "MERGED", id);
    await expect(
      resolveCanonicalTopicForMergedWriteLock(fakeTransaction([a]), a),
    ).resolves.toBeNull();
  });

  it("iki düğümlü döngüde (A -> B -> A) null döner", async () => {
    const a = topic(
      "00000000-0000-4000-8000-000000000001",
      1,
      "MERGED",
      "00000000-0000-4000-8000-000000000002",
    );
    const b = topic(
      "00000000-0000-4000-8000-000000000002",
      2,
      "MERGED",
      "00000000-0000-4000-8000-000000000001",
    );
    await expect(
      resolveCanonicalTopicForMergedWriteLock(fakeTransaction([a, b]), a),
    ).resolves.toBeNull();
  });

  it("derinlik sınırını aşan 17 adımlık zincirde null döner", async () => {
    const chain: FakeTopic[] = [];
    for (let i = 0; i < 17; i += 1) {
      chain.push(
        topic(
          `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
          i + 1,
          "MERGED",
          `00000000-0000-4000-8000-${String(i + 2).padStart(12, "0")}`,
        ),
      );
    }
    chain.push(topic("00000000-0000-4000-8000-000000000018", 18, "ACTIVE", null));
    await expect(
      resolveCanonicalTopicForMergedWriteLock(fakeTransaction(chain), chain[0]!),
    ).resolves.toBeNull();
  });
});
