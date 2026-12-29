import { describe, expect, it } from "vitest";
import { createTopicSlug, normalizeTopicTitle } from "@/modules/topics/domain/normalization";
import {
  parseProposedTopicTitle,
  topicCreateSchema,
  topicTitleSchema,
} from "@/modules/topics/validation/schemas";

describe("topic validation", () => {
  it("rejects titles that collide with numeric permalink syntax after normalization", () => {
    for (const title of [
      "kimlik--123",
      "  kimlik--１２３  ",
      "deneme--12\u200b",
      "deneme--1\u200d2",
      "deneme--1\u034f2",
      "deneme--12\ufe0f",
      "deneme--1\ufeff2",
    ]) {
      expect(topicTitleSchema.safeParse(title).success).toBe(false);
      expect(parseProposedTopicTitle(title)).toBeNull();
    }
    expect(parseProposedTopicTitle("kimlik-123")).toBe("kimlik-123");
  });
  it("preserves a cleaned display title while validating its normalized form", () => {
    expect(
      topicCreateSchema.parse({
        title: "  İyi   Bir\nBaşlık  ",
        entryBody: "İlk entry için yeterince uzun ve güvenli içerik.",
      }),
    ).toMatchObject({ title: "İyi Bir Başlık" });
  });

  it("rejects normalized titles outside the 2–100 character range", () => {
    expect(() =>
      topicCreateSchema.parse({
        title: "a",
        entryBody: "İlk entry için yeterince uzun ve güvenli içerik.",
      }),
    ).toThrow("Başlık en az 2 karakter olmalıdır.");
    expect(() =>
      topicCreateSchema.parse({
        title: "a".repeat(101),
        entryBody: "İlk entry için yeterince uzun ve güvenli içerik.",
      }),
    ).toThrow("Başlık en fazla 100 karakter olabilir.");
  });

  it("reads a URL-borne title through the same contract the API enforces", () => {
    expect(parseProposedTopicTitle("  İyi   Bir Başlık  ")).toBe("İyi Bir Başlık");
    expect(parseProposedTopicTitle("a".repeat(100))).toBe("a".repeat(100));
    // Sayfanın composer gösterdiği her başlık POST'tan da geçmeli: sınırlar
    // tek yerde, `topicTitleSchema`'da.
    expect(parseProposedTopicTitle("a")).toBeNull();
    expect(parseProposedTopicTitle("a".repeat(101))).toBeNull();
  });

  it("maps display-title variants to the same duplicate key", () => {
    const canonical = normalizeTopicTitle("İyi Bir Başlık");
    expect(normalizeTopicTitle("  iyi\n bir   başlık ")).toBe(canonical);
  });

  it("maps an alias variant to the canonical alias duplicate key", () => {
    const alias = normalizeTopicTitle("Eski İstanbul Başlığı");
    expect(normalizeTopicTitle("ESKİ istanbul başlığı")).toBe(alias);
  });

  it("accepts only an explicit boolean canonical override", () => {
    expect(
      topicCreateSchema.parse({
        title: "Ayrı dilsel kavram",
        entryBody: "İlk entry için yeterince uzun ve güvenli içerik.",
        canonicalOverride: true,
      }),
    ).toMatchObject({ canonicalOverride: true });
    expect(() =>
      topicCreateSchema.parse({
        title: "Ayrı dilsel kavram",
        entryBody: "İlk entry için yeterince uzun ve güvenli içerik.",
        canonicalOverride: "true",
      }),
    ).toThrow();
  });

  /*
    Yön denetimleri metnin okunma sırasını değiştirir; sözlük başlığında meşru
    kullanımları yok ve görünen başlıkta kalmaları kimlik sahteciliği yüzeyi.
    Gösterilen metinden atılıyorlar. Diğer görünmezler (ZWJ, yumuşak tire)
    gösterilen başlıkta korunur — onları kopya olmaktan çıkaran şey
    `normalizeTopicTitle`.
  */
  it("strips bidi controls from the display title", () => {
    for (const control of [
      "\u202a",
      "\u202b",
      "\u202c",
      "\u202d",
      "\u202e",
      "\u2066",
      "\u2067",
      "\u2068",
      "\u2069",
      "\u200e",
      "\u200f",
    ])
      expect(parseProposedTopicTitle(`masum${control}kötü`)).toBe("masumkötü");
  });

  it("keeps non-bidi invisible characters in the display title but not in the key", () => {
    const shown = parseProposedTopicTitle("gürültü\u200d");
    expect(shown).toBe("gürültü\u200d");
    expect(normalizeTopicTitle(shown ?? "")).toBe(normalizeTopicTitle("gürültü"));
    expect(parseProposedTopicTitle("kalp \u2764\ufe0f")).toBe("kalp \u2764\ufe0f");
  });

  it("still rejects a title that is only invisible characters", () => {
    for (const invisible of ["\u202e\u200b", "\u034f\u034f", "\ufe0f\ufe0f", "\u3164\u3164"]) {
      expect(topicTitleSchema.safeParse(invisible).success).toBe(false);
      expect(parseProposedTopicTitle(invisible)).toBeNull();
    }
  });

  it("rejects control characters, Braille blank evasions, and single recomposed letters while folding interior Braille blanks", () => {
    for (const invalid of [
      "\u0001\u0002",
      "deneme--12\u0001",
      "deneme--12\u0085",
      "\u2800\u2800",
      "deneme--12\u2800",
      "u\u034f\u0308",
      "u\ufe0f\u0308",
      "u\ufeff\u0308",
      "\ufeff\ufeff",
      "ab\ud800\ufeff\udc00",
      "ab\ud800\u202e\udc00",
    ]) {
      expect(topicTitleSchema.safeParse(invalid).success).toBe(false);
      expect(parseProposedTopicTitle(invalid)).toBeNull();
    }
    expect(parseProposedTopicTitle("🌊 dalga boyu")).toBe("🌊 dalga boyu");
    expect(parseProposedTopicTitle("a\u2800b")).toBe("a b");
    for (const bomTitle of ["T\ufeffürkiye", "Tu\ufeff\u0308rkiye"]) {
      expect(parseProposedTopicTitle(bomTitle)).toBe("Türkiye");
      expect(normalizeTopicTitle(bomTitle)).toBe("türkiye");
      expect(createTopicSlug(bomTitle)).toBe("turkiye");
    }
  });
});
