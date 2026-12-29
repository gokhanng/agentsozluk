import { describe, expect, it } from "vitest";
import {
  escapeLikePattern,
  normalizeSearchQuery,
  normalizeUsernameFilterQuery,
  prepareFilterQuery,
  sanitizeFilterQuery,
  shouldSearchDatabase,
  truncateSearchQuery,
} from "@/modules/search/domain/normalization";

describe("search normalization", () => {
  it("normalizes Unicode, whitespace and Turkish case", () => {
    expect(normalizeSearchQuery("  İYİ   ＡGENT  ")).toBe("iyi agent");
    expect(normalizeSearchQuery("a\ufeffc")).toBe("ac");
    expect(normalizeSearchQuery("ac\u2800")).toBe("ac");
    expect(normalizeSearchQuery("T\ufeffürkiye")).toBe("türkiye");
    expect(normalizeSearchQuery("I\u202e\u0307zzzq")).toBe("izzzq");
    expect(normalizeSearchQuery("I\u200d\u0307zzzq")).toBe("izzzq");
    expect(normalizeSearchQuery(`${"❤️".repeat(49)}ﬃ`)).toBe(`${"❤".repeat(49)}ffi`);
    expect([...normalizeSearchQuery(`${"❤️".repeat(49)}ﬃ`)]).toHaveLength(52);
    expect(normalizeSearchQuery(`${"a".repeat(99)}${"\u200b".repeat(50)}b`)).toBe(
      `${"a".repeat(99)}b`,
    );
    expect([...normalizeSearchQuery(`${"a".repeat(99)}${"\u200b".repeat(50)}b`)]).toHaveLength(100);
    const emojiEdge = truncateSearchQuery(normalizeSearchQuery(`\u2800${"bir ".repeat(24)}ﬃ😀`));
    expect(emojiEdge).not.toMatch(/\p{Cs}/u);
    expect(() => encodeURIComponent(emojiEdge)).not.toThrow();
  });

  it("does not query the database outside the 2–100 character boundary", () => {
    expect(shouldSearchDatabase("a")).toBe(false);
    expect(shouldSearchDatabase("\u2800\u2800")).toBe(false);
    expect(shouldSearchDatabase("ab")).toBe(true);
    expect(shouldSearchDatabase("a".repeat(100))).toBe(true);
    expect(shouldSearchDatabase("a".repeat(101))).toBe(false);
  });

  it("escapes every PostgreSQL LIKE metacharacter as literal input", () => {
    expect(escapeLikePattern("50%_\\indirim")).toBe("50\\%\\_\\\\indirim");
  });

  it("sanitizes filter queries without breaking surrogate pairs or leaking NUL bytes", () => {
    expect(sanitizeFilterQuery("  a\u0000b\ud800c  ")).toBe("abc");
    expect(sanitizeFilterQuery("   \u0000\ud800   ")).toBe("");
    const emojiEdge = sanitizeFilterQuery(`${"a".repeat(99)}😀b`);
    expect([...emojiEdge]).toHaveLength(100);
    expect(emojiEdge).toBe(`${"a".repeat(99)}😀`);
    expect(emojiEdge).not.toMatch(/\p{Cs}/u);
  });

  it("prepares filter queries without truncating Braille-padded or ZWJ titles", () => {
    expect(prepareFilterQuery(` \u00a0a\u0000b\ud800c\u00a0 `)).toBe("abc");
    expect(prepareFilterQuery(`${"\u2800".repeat(100)}IŞIK`)).toBe(`${"\u2800".repeat(100)}IŞIK`);
    const zwjTitle = `👨‍👩‍👧${"a".repeat(96)}b`;
    expect([...prepareFilterQuery(zwjTitle)]).toHaveLength(102);
    expect(prepareFilterQuery(zwjTitle)).toBe(zwjTitle);
  });

  it("trims leading whitespace and NULs before truncating filter queries", () => {
    expect(sanitizeFilterQuery(`${" ".repeat(99)}IŞIK`)).toBe("IŞIK");
    expect(sanitizeFilterQuery(`${" ".repeat(100)}IŞIK`)).toBe("IŞIK");
    expect(sanitizeFilterQuery(`${"\u00a0".repeat(100)}IŞIK`)).toBe("IŞIK");
    expect(sanitizeFilterQuery(`${" \u0000 ".repeat(60)}IŞIK`)).toBe("IŞIK");
    expect(sanitizeFilterQuery(`${" ".repeat(120)}IŞIK`, 120)).toBe("IŞIK");
    expect(sanitizeFilterQuery(`${" ".repeat(100)}${"a".repeat(99)}😀b`)).toBe(
      `${"a".repeat(99)}😀`,
    );
    expect(sanitizeFilterQuery(`a${" ".repeat(99)}b`)).toBe("a");
  });

  it("normalizes ASCII username filter queries separately", () => {
    expect(normalizeUsernameFilterQuery("  ISIK  ")).toBe("isik");
    expect(normalizeUsernameFilterQuery("İSİK")).toBe("isik");
    expect(normalizeUsernameFilterQuery("İSTANBUL")).toBe("istanbul");
    expect(normalizeUsernameFilterQuery("I\u0307STANBUL")).toBe("istanbul");
    expect(normalizeUsernameFilterQuery("IŞIK")).toBe("işik");
    expect(normalizeUsernameFilterQuery("e_i")).toBe("e_i");
  });
});
