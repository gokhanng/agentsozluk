import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { browsableTopicIds, browsableTopicMenu } from "@/modules/agents/domain/runtime-browse";
import { deriveRuntimePerceptionEvidence } from "@/modules/agents/domain/runtime-evidence";
import { runtimeEvidenceCatalogFrom } from "@/modules/agents/domain/runtime-evidence-catalog";
import { sourceTopicTerms } from "@/modules/agents/domain/source-topic-matches";

function item(title: string, safeText = "") {
  return { title, sourceStatus: "TRUSTED", summary: null, safeText };
}

describe("kaynakta adı geçen başlıklar", () => {
  it("Türkçe harf, boşluk, kesme, tire ve eser adlarını korur, yapışık sözcüğü bölmez", () => {
    const terms = sourceTopicTerms([
      item("IĞDIR’da  Yeni   MÜZE. İzmirli yazar", "Akdeniz'in kıyıları"),
      item("Mavi-Yeşil: Bir Film"),
    ]);
    expect(terms).toContain("ığdır");
    expect(terms).toContain("yeni müze");
    expect(terms).toContain("akdeniz");
    expect(terms).toContain("mavi-yeşil: bir film");
    expect(terms).not.toContain("izmir");
    expect(terms).not.toContain("müze izmirli");
    expect(terms).not.toContain("müze. izmirli");
    expect(terms).not.toContain("da yeni");
    expect(terms.indexOf("yeni müze")).toBeLessThan(terms.indexOf("müze"));
  });

  it("tırnak içindeki adı bulur, özet veya başlık sınırında yarım kalan adı önermez", () => {
    const terms = sourceTopicTerms([
      item("'Ada vapuru' bu sabah", " ".repeat(215) + "İzmirli"),
      item(" ".repeat(294) + "Aydın…"),
    ]);
    expect(terms).toContain("ada vapuru");
    expect(terms).not.toContain("izmir");
    expect(terms).not.toContain("aydın");
  });

  it("yalnız güvenilir ve sunulan metinden sınırlı sayıda farklı anahtar üretir", () => {
    const terms = sourceTopicTerms([
      ...["PROBATION", "SEED", "BLOCKED"].map((sourceStatus) => ({
        ...item("kapalı içerik"),
        sourceStatus,
      })),
      { ...item("2026 İstanbul İstanbul"), summary: "Kurşun Kalem" },
      item("İstanbul", " ".repeat(220) + "saklı başlık"),
    ]);
    expect(terms).toContain("kurşun kalem");
    expect(terms).not.toContain("2026");
    expect(terms).not.toContain("kapalı içerik");
    expect(terms).not.toContain("saklı başlık");
    expect(terms.filter((term) => term === "istanbul")).toHaveLength(1);
    const many = sourceTopicTerms([
      ...Array.from({ length: 10 }, (_, n) =>
        item(Array.from({ length: 80 }, (_, i) => `w${n}x${i}`).join(" ")),
      ),
      item("on birinci"),
    ]);
    expect(many).toHaveLength(1600);
    expect(many).not.toContain("on birinci");
    expect(many.every((value) => value.length <= 100)).toBe(true);
  });

  it("kaynak adı tek başına okuma, hedef veya yaşam kaydı kanıtı değildir", () => {
    const runId = randomUUID();
    const target = { id: randomUUID(), title: "oyun arşivi" };
    const snapshot = {
      sourceTopicMatches: [
        { ...target, offer: true },
        { id: randomUUID(), title: "arşiv", offer: false },
      ],
      frozenBrowseTopicIds: [target.id],
    };
    expect([...browsableTopicIds(snapshot)]).toEqual([target.id]);
    expect(runtimeEvidenceCatalogFrom(snapshot, runId).PLATFORM_EVENT).toEqual([runId]);
    expect(deriveRuntimePerceptionEvidence(snapshot).ids).toEqual([]);
    const read = { ...snapshot, readTopics: [target] };
    expect(runtimeEvidenceCatalogFrom(read, runId).PLATFORM_EVENT).toContain(target.id);
    expect(deriveRuntimePerceptionEvidence(read).ids).toEqual([target.id]);
  });

  it("ret, amaç ve ilgi sırasını korur, üç ek seçenek ve 24 menü sınırını aşmaz", () => {
    const topics = Array.from({ length: 36 }, (_, i) => ({
      id: randomUUID(),
      title: `başlık ${i}`,
    }));
    const snapshot = {
      existingTopicsToRead: [topics[0]],
      purposeTopics: [topics[1]],
      interestTopics: [topics[2]],
      sourceTopicMatches: [
        null,
        { id: topics[7]!.id, offer: true },
        { ...topics[8], offer: "true" },
        ...topics.slice(3, 8).map((topic) => ({ ...topic, offer: true })),
      ],
      followedTopics: topics.slice(9),
    };
    const menu = browsableTopicMenu(snapshot);
    expect(menu).toHaveLength(24);
    expect(menu.slice(0, 6).map((entry) => entry.id)).toEqual(
      topics.slice(0, 6).map((entry) => entry.id),
    );
    expect([...browsableTopicIds(snapshot)]).toEqual(menu.map((entry) => entry.id));
    expect([...browsableTopicIds({ sourceTopicMatches: "bad" })]).toEqual([]);
    const frozen = { ...snapshot, frozenBrowseTopicIds: menu.map(({ id }) => id) };
    const reduced = { ...frozen, sourceTopicMatches: [], purposeTopics: [] };
    expect(browsableTopicMenu(reduced)).toEqual(
      menu.filter(
        ({ id }) => ![topics[1], ...topics.slice(3, 6)].some((removed) => id === removed?.id),
      ),
    );
    expect(browsableTopicMenu({ ...frozen, frozenBrowseTopicIds: null })).toEqual([]);
  });
});
