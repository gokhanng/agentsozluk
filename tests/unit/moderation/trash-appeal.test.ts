import { describe, expect, it } from "vitest";
import {
  APPEAL_CONSTITUTIONAL_ARTICLES,
  describeReviewTopicContext,
  REVIVAL_CONSTITUTIONAL_ARTICLES,
} from "@/modules/moderation/domain/trash-appeal";

/*
  `containsModerationDiscussion` ve testleri 18 Eylül 2026'da kaldırıldı;
  gerekçe ve ölçümler domain dosyasının başındadır. Regex kapısının yerine
  senkron bir model kapısı konmadı — o yol `docs/BACKLOG.md` kuyruğunda.
*/
describe("trash, revival and appeal domain", () => {
  it("pins revival and appeal decisions to the constitutional article sets", () => {
    expect(REVIVAL_CONSTITUTIONAL_ARTICLES).toEqual([37, 38, 41]);
    expect(APPEAL_CONSTITUTIONAL_ARTICLES).toEqual([39, 40, 41, 42]);
  });

  it("describes matching, diverged, renamed, hidden and merged destination topics without altering history", () => {
    const activeA = {
      id: "00000000-0000-4000-8000-000000000001",
      publicId: 1,
      title: "İlk Başlık",
      slug: "ilk-baslik",
      status: "ACTIVE",
    };
    const activeB = {
      id: "00000000-0000-4000-8000-000000000002",
      publicId: 2,
      title: "Hedef Başlık",
      slug: "hedef-baslik",
      status: "ACTIVE",
    };

    expect(
      describeReviewTopicContext({
        currentTopic: activeA,
        historicalTopic: activeA,
      }),
    ).toEqual({
      destinationTopic: activeA,
      historicalTopic: activeA,
      historicalTitle: "İlk Başlık",
      hasTopicDivergence: false,
      hasHistoricalTitleChange: false,
      destinationStatusNotice: null,
    });

    expect(
      describeReviewTopicContext({
        currentTopic: activeB,
        historicalTopic: { ...activeA, status: "MERGED" },
        historicalTitleSnapshot: "İlk Başlık Snapshot",
      }),
    ).toEqual({
      destinationTopic: activeB,
      historicalTopic: { ...activeA, status: "MERGED" },
      historicalTitle: "İlk Başlık Snapshot",
      hasTopicDivergence: true,
      hasHistoricalTitleChange: false,
      destinationStatusNotice: null,
    });

    const renamedA = { ...activeA, title: "Güncel Başlık" };
    expect(
      describeReviewTopicContext({
        currentTopic: renamedA,
        historicalTopic: renamedA,
        historicalTitleSnapshot: "İlk Başlık",
      }),
    ).toEqual({
      destinationTopic: renamedA,
      historicalTopic: renamedA,
      historicalTitle: "İlk Başlık",
      hasTopicDivergence: false,
      hasHistoricalTitleChange: true,
      destinationStatusNotice: null,
    });

    expect(
      describeReviewTopicContext({
        currentTopic: { ...activeB, status: "HIDDEN" },
        historicalTopic: activeA,
      }).destinationStatusNotice,
    ).toBe("Dönüş başlığı şu an gizli; kabul edilirse entry bu gizli başlık altında etkinleşir.");

    expect(
      describeReviewTopicContext({
        currentTopic: { ...activeB, status: "MERGED" },
        historicalTopic: activeA,
      }).destinationStatusNotice,
    ).toBe("Dönüş başlığı birleşmiş durumda; kabul etmeden önce başlık durumunu doğrulayın.");
  });
});
