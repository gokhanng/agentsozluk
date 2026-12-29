import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
    "a\u200b",
    "deneme--1\u200d2",
  ])("omits the unopened-topic link for rejected query %j", async (query) => {
    const html = renderToStaticMarkup(
      await SearchPage({ searchParams: Promise.resolve({ q: query }) }),
    );
    expect(html).toContain("Bu aramayla eşleşen başlık, entry veya yazar yok.");
    expect(html).not.toContain('href="/baslik/');
    expect(html).not.toContain("başlığını aç");
  });

  it.each(["a\u2800", "a\u0301"])(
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
});
