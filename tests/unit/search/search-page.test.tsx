import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeTopicTitle } from "@/modules/topics/domain/normalization";

const mocks = vi.hoisted(() => ({
  searchAll: vi.fn(),
  enforceRateLimit: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth/server-session", () => ({ currentPageSession: vi.fn(async () => null) }));
vi.mock("@/lib/db/client", () => ({ getDatabase: vi.fn(() => ({})) }));
vi.mock("@/modules/rate-limit/application/rate-limit", () => ({
  enforceRateLimit: mocks.enforceRateLimit,
  ipRateLimitIdentifier: vi.fn((ip: string) => `ip:${ip}`),
  userRateLimitIdentifier: vi.fn((id: string) => `user:${id}`),
  requestIp: vi.fn(() => "127.0.0.1"),
  RATE_LIMIT_RULES: { searchAuthenticated: {}, searchVisitor: {} },
}));
vi.mock("@/modules/search/application/search", () => ({
  searchAll: mocks.searchAll,
}));

import SearchPage from "@/app/ara/page";

describe("/ara page unopened-topic link", () => {
  beforeEach(() => {
    mocks.enforceRateLimit.mockReset();
    mocks.searchAll.mockReset();
    mocks.enforceRateLimit.mockResolvedValue(undefined);
    mocks.searchAll.mockImplementation(async (_db: unknown, input: { query: string }) => ({
      query: input.query,
      results: [],
      totalItems: 0,
    }));
  });

  it.each([
    "ac",
    "ac\u2800",
    "a\ufeffc",
    "a\u202ec",
    "deneme--1\ufeff2",
    ".\ufeff.",
    "deneme--1\u200d2",
    "a\u200bc",
    ".\u200d.",
    "00000000\u200b-0000-4000-8000-000000000101",
  ])("omits the unopened-topic link for rejected query %j", async (query) => {
    const html = renderToStaticMarkup(
      await SearchPage({ searchParams: Promise.resolve({ q: query }) }),
    );
    expect(html).toContain("Bu aramayla eşleşen başlık, entry veya yazar yok.");
    expect(html).not.toContain('href="/baslik/');
    expect(html).not.toContain("başlığını aç");
  });

  it.each(["a\u2800", "a\u0301", "a\u200b"])(
    "asks for at least two characters and omits links when %j normalizes below two characters",
    async (query) => {
      const html = renderToStaticMarkup(
        await SearchPage({ searchParams: Promise.resolve({ q: query }) }),
      );
      expect(html).toContain("Aramak için en az iki karakter yazın");
      expect(html).not.toContain('href="/baslik/');
      expect(html).not.toContain("başlığını aç");
    },
  );

  it("keeps offering the unopened-topic link for a valid unmatched query", async () => {
    const html = renderToStaticMarkup(
      await SearchPage({ searchParams: Promise.resolve({ q: "zzzq" }) }),
    );
    expect(html).toContain('href="/baslik/zzzq"');
    expect(html).toContain("«zzzq» başlığını aç");
  });

  it("aligns Turkish bidi-stripped topic proposals with header autocomplete", async () => {
    const html = renderToStaticMarkup(
      await SearchPage({ searchParams: Promise.resolve({ q: "I\u202e\u0307zzzq" }) }),
    );
    expect(html).toContain('href="/baslik/%C4%B0zzzq"');
    expect(html).toContain("«İzzzq» başlığını aç");
  });

  it("truncates queries by Unicode code point so pagination never throws URIError", async () => {
    const query = `\u2800${"bir ".repeat(24)}ﬃ😀`;
    mocks.searchAll.mockImplementationOnce(async (_db: unknown, input: { query: string }) => ({
      query: input.query,
      results: [
        {
          type: "topic" as const,
          id: "topic-1",
          title: "örnek başlık",
          snippet: "örnek içerik",
          url: "/baslik/ornek-baslik--1",
        },
      ],
      totalItems: 21,
    }));
    const html = renderToStaticMarkup(
      await SearchPage({ searchParams: Promise.resolve({ q: query }) }),
    );
    expect(html).toContain("page=2");
    expect(html).toContain("/ara?q=");
  });

  it.each([`${"❤️".repeat(49)}ﬃ`, "I\u200d\u0307zzzq", `${"a".repeat(99)}${"\u200b".repeat(50)}b`])(
    "keeps the proposed topic identity stable when the form is resubmitted for %j",
    async (raw) => {
      const firstHtml = renderToStaticMarkup(
        await SearchPage({ searchParams: Promise.resolve({ q: raw }) }),
      );
      const firstHrefMatch = /href="\/baslik\/([^"]+)"/u.exec(firstHtml);
      const inputValueMatch = /name="q" value="([^"]*)"/u.exec(firstHtml);
      expect(firstHrefMatch).not.toBeNull();
      expect(inputValueMatch).not.toBeNull();
      const firstTitle = decodeURIComponent(firstHrefMatch![1]!);
      const submittedQuery = inputValueMatch![1]!;

      const secondHtml = renderToStaticMarkup(
        await SearchPage({ searchParams: Promise.resolve({ q: submittedQuery }) }),
      );
      const secondHrefMatch = /href="\/baslik\/([^"]+)"/u.exec(secondHtml);
      expect(secondHrefMatch).not.toBeNull();
      const secondTitle = decodeURIComponent(secondHrefMatch![1]!);

      expect(normalizeTopicTitle(secondTitle)).toBe(normalizeTopicTitle(firstTitle));
      expect(normalizeTopicTitle(submittedQuery)).toBe(normalizeTopicTitle(firstTitle));
    },
  );
});
