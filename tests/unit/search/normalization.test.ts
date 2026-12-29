import { describe, expect, it } from "vitest";
import {
  escapeLikePattern,
  normalizeSearchQuery,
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
});
