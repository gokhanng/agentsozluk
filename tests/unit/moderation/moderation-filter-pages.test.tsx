// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireModerationPage: vi.fn(),
  requireAgentAdminPage: vi.fn(),
  getDatabase: vi.fn(() => ({})),
  getModerationTopics: vi.fn(),
  getModerationUsers: vi.fn(),
  getCanonicalSeedEntries: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/moderasyon/basliklar",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/config/writer-intake", () => ({ writerIntakeOpen: () => false }));
vi.mock("@/lib/auth/server-session", () => ({
  requireModerationPage: mocks.requireModerationPage,
  requireAgentAdminPage: mocks.requireAgentAdminPage,
}));
vi.mock("@/lib/db/client", () => ({
  getDatabase: mocks.getDatabase,
}));
vi.mock("@/modules/moderation/application/queries", () => ({
  getModerationTopics: mocks.getModerationTopics,
  getModerationUsers: mocks.getModerationUsers,
}));
vi.mock("@/modules/moderation", () => ({
  getCanonicalSeedEntries: mocks.getCanonicalSeedEntries,
}));

import ModerationTopicsPage from "@/app/moderasyon/basliklar/page";
import ModerationUsersPage from "@/app/moderasyon/kullanicilar/page";
import SeedVisibilityPage from "@/app/moderasyon/seedler/page";

const adminSession = {
  userId: "00000000-0000-4000-8000-000000000001",
  user: { role: "ADMIN", status: "ACTIVE", username: "admin", displayName: "Admin" },
};

describe("moderation filter pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireModerationPage.mockResolvedValue(adminSession);
    mocks.requireAgentAdminPage.mockResolvedValue(adminSession);
  });

  afterEach(() => {
    cleanup();
  });

  it("keeps seed filter input uncapped, passes Braille/ZWJ queries intact, and compacts pagination hrefs", async () => {
    const brailleQuery = `${"\u2800".repeat(120)}IŞIK`;
    mocks.getCanonicalSeedEntries.mockResolvedValue([[], 40]);
    const brailleView = await SeedVisibilityPage({
      searchParams: Promise.resolve({ q: brailleQuery }),
    });
    render(brailleView);
    const input = screen.getByLabelText("Başlık, entry veya yazar ara");
    expect(input).not.toHaveAttribute("maxlength");
    expect(mocks.getCanonicalSeedEntries).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { query: brailleQuery, skip: 0, take: 20 },
    );

    cleanup();
    const zwjTitle = `👨‍👩‍👧${"a".repeat(96)}b`;
    render(await SeedVisibilityPage({ searchParams: Promise.resolve({ q: zwjTitle }) }));
    expect(mocks.getCanonicalSeedEntries).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      { query: zwjTitle, skip: 0, take: 20 },
    );

    cleanup();
    const longSpaced = `a${" ".repeat(10_000)}b`;
    render(await SeedVisibilityPage({ searchParams: Promise.resolve({ q: longSpaced }) }));
    const nextHref = screen.getByRole("link", { name: "Sonraki sayfa" }).getAttribute("href");
    expect(nextHref).toBe("?q=a+b&scope=topic&page=2");
    expect(nextHref).not.toContain("\u200b");
    expect(Buffer.byteLength(nextHref!, "utf8")).toBeLessThan(2048);

    cleanup();
    mocks.getCanonicalSeedEntries.mockResolvedValue([[], 60]);
    const page2View = await SeedVisibilityPage({
      searchParams: Promise.resolve({ q: "a b", scope: "topic", page: "2" }),
    });
    const { container } = render(page2View);
    expect(mocks.getCanonicalSeedEntries).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      { query: "a b", topicOnly: true, skip: 20, take: 20 },
    );
    const page2Input = screen.getByLabelText("Başlık, entry veya yazar ara") as HTMLInputElement;
    expect(page2Input.value).toBe("a b");
    expect(page2Input.value).not.toContain("\u200b");
    expect(container.querySelector('form [name="scope"]')).toBeNull();
    expect(screen.getByRole("link", { name: "Sonraki sayfa" })).toHaveAttribute(
      "href",
      "?q=a+b&scope=topic&page=3",
    );

    cleanup();
    render(await SeedVisibilityPage({ searchParams: Promise.resolve({ q: "a bc" }) }));
    expect(mocks.getCanonicalSeedEntries).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      { query: "a bc", skip: 0, take: 20 },
    );
  });

  it("compacts long whitespace queries in topic and user moderation pagination links", async () => {
    const longSpaced = `a${" ".repeat(10_000)}b`;
    mocks.getModerationTopics.mockResolvedValue([[], 40]);
    render(await ModerationTopicsPage({ searchParams: Promise.resolve({ q: longSpaced }) }));
    expect(screen.getByRole("link", { name: "Sonraki sayfa" })).toHaveAttribute(
      "href",
      "?q=a%20b&page=2",
    );

    cleanup();
    mocks.getModerationUsers.mockResolvedValue([[], 40]);
    render(await ModerationUsersPage({ searchParams: Promise.resolve({ q: longSpaced }) }));
    expect(screen.getByRole("link", { name: "Sonraki sayfa" })).toHaveAttribute(
      "href",
      "?q=a%20b&page=2",
    );
  });
});
