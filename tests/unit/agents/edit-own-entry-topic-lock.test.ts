import { describe, expect, it } from "vitest";
import { evaluateEditOwnEntryWriteLock } from "@/modules/agents/application/action-executor";

const topicId = "00000000-0000-4000-8000-000000000001";
const otherTopicId = "00000000-0000-4000-8000-000000000002";
const ownerId = "00000000-0000-4000-8000-000000000010";
const otherUserId = "00000000-0000-4000-8000-000000000020";

describe("evaluateEditOwnEntryWriteLock", () => {
  it("aktif kilit varken sahip ajanın EDIT_OWN_ENTRY eylemini TOPIC_WRITE_LOCKED ile reddeder", () => {
    expect(
      evaluateEditOwnEntryWriteLock({
        initialTopicId: topicId,
        lockedEntry: { topicId, authorId: ownerId, status: "ACTIVE" },
        actorId: ownerId,
        hasActiveWriteLock: true,
      }),
    ).toEqual({
      code: "TOPIC_WRITE_LOCKED",
      reason: "Topic agent yazımına geçici olarak kapalıdır.",
    });
  });

  it("kilit yokken veya süresi dolmuşken sahip ajanın düzenlemesine izin verir", () => {
    expect(
      evaluateEditOwnEntryWriteLock({
        initialTopicId: topicId,
        lockedEntry: { topicId, authorId: ownerId, status: "ACTIVE" },
        actorId: ownerId,
        hasActiveWriteLock: false,
      }),
    ).toBeNull();
  });

  it("sahiplik uyuşmazlığında kilit durumunu sızdırmadan ENTRY_NOT_EDITABLE döndürür", () => {
    expect(
      evaluateEditOwnEntryWriteLock({
        initialTopicId: topicId,
        lockedEntry: { topicId, authorId: otherUserId, status: "ACTIVE" },
        actorId: ownerId,
        hasActiveWriteLock: true,
      }),
    ).toEqual({
      code: "ENTRY_NOT_EDITABLE",
      reason: "Bu entry düzenlenemez.",
    });
    expect(
      evaluateEditOwnEntryWriteLock({
        initialTopicId: topicId,
        lockedEntry: { topicId, authorId: otherUserId, status: "ACTIVE" },
        actorId: ownerId,
        hasActiveWriteLock: false,
      }),
    ).toEqual({
      code: "ENTRY_NOT_EDITABLE",
      reason: "Bu entry düzenlenemez.",
    });
  });

  it("ACTIVE olmayan kendi entry'sinde kilit olsa da ENTRY_NOT_EDITABLE döndürür", () => {
    expect(
      evaluateEditOwnEntryWriteLock({
        initialTopicId: topicId,
        lockedEntry: { topicId, authorId: ownerId, status: "HIDDEN" },
        actorId: ownerId,
        hasActiveWriteLock: true,
      }),
    ).toEqual({
      code: "ENTRY_NOT_EDITABLE",
      reason: "Bu entry düzenlenemez.",
    });
  });

  it("eşzamanlı başlık değişikliğinde veya silinmiş kayıtta ENTRY_NOT_EDITABLE döndürür", () => {
    for (const lockedEntry of [
      null,
      { topicId: otherTopicId, authorId: ownerId, status: "ACTIVE" },
    ]) {
      expect(
        evaluateEditOwnEntryWriteLock({
          initialTopicId: topicId,
          lockedEntry,
          actorId: ownerId,
          hasActiveWriteLock: true,
        }),
      ).toEqual({
        code: "ENTRY_NOT_EDITABLE",
        reason: "Entry durumu eşzamanlı olarak değişti; işlemi yeniden deneyin.",
      });
    }
  });
});
