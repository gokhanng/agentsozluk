// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

  it("resets dirty filter inputs across pagination rerenders and prevents invisible characters from leaking into FormData", async () => {
    const invisibleSpaced = `a${"\u200b".repeat(160)}b`;
    mocks.getCanonicalSeedEntries.mockResolvedValue([[], 60]);
    const { rerender } = render(
      await SeedVisibilityPage({ searchParams: Promise.resolve({ q: invisibleSpaced }) }),
    );
    const seedInput1 = screen.getByLabelText("Başlık, entry veya yazar ara") as HTMLInputElement;
    fireEvent.change(seedInput1, { target: { value: "x" } });
    fireEvent.change(seedInput1, { target: { value: invisibleSpaced } });
    expect(screen.getByRole("link", { name: "Sonraki sayfa" })).toHaveAttribute(
      "href",
      "?q=ab&scope=topic&page=2",
    );

    rerender(
      await SeedVisibilityPage({
        searchParams: Promise.resolve({ q: "ab", scope: "topic", page: "2" }),
      }),
    );
    const seedInput2 = screen.getByLabelText("Başlık, entry veya yazar ara") as HTMLInputElement;
    expect(seedInput2.value).toBe("ab");
    const seedForm2 = seedInput2.closest("form")!;
    expect(new FormData(seedForm2).get("q")).toBe("ab");
    expect(new FormData(seedForm2).get("scope")).toBeNull();

    rerender(
      await SeedVisibilityPage({
        searchParams: Promise.resolve({ q: "ab", scope: "topic", page: "3" }),
      }),
    );
    const seedInput3 = screen.getByLabelText("Başlık, entry veya yazar ara") as HTMLInputElement;
    expect(seedInput3.value).toBe("ab");
    expect(new FormData(seedInput3.closest("form")!).get("q")).toBe("ab");
    fireEvent.change(seedInput3, { target: { value: "abc" } });
    const submittedSeedQuery = new FormData(seedInput3.closest("form")!).get("q");
    expect(submittedSeedQuery).toBe("abc");
    expect(String(submittedSeedQuery)).toHaveLength(3);
    expect(submittedSeedQuery).not.toContain("\u200b");

    cleanup();
    const longSpaced = `a${" ".repeat(10_000)}b`;
    mocks.getModerationTopics.mockResolvedValue([[], 40]);
    const topicsRender = render(
      await ModerationTopicsPage({ searchParams: Promise.resolve({ q: longSpaced }) }),
    );
    const topicInput1 = screen.getByLabelText("Başlık ara") as HTMLInputElement;
    fireEvent.change(topicInput1, { target: { value: "x" } });
    fireEvent.change(topicInput1, { target: { value: longSpaced } });
    topicsRender.rerender(
      await ModerationTopicsPage({ searchParams: Promise.resolve({ q: "a b", page: "2" }) }),
    );
    const topicInput2 = screen.getByLabelText("Başlık ara") as HTMLInputElement;
    expect(topicInput2.value).toBe("a b");
    expect(new FormData(topicInput2.closest("form")!).get("q")).toBe("a b");

    cleanup();
    mocks.getModerationUsers.mockResolvedValue([[], 40]);
    const usersRender = render(
      await ModerationUsersPage({ searchParams: Promise.resolve({ q: longSpaced }) }),
    );
    const userInput1 = screen.getByLabelText("Kullanıcı ara") as HTMLInputElement;
    fireEvent.change(userInput1, { target: { value: "x" } });
    fireEvent.change(userInput1, { target: { value: longSpaced } });
    usersRender.rerender(
      await ModerationUsersPage({ searchParams: Promise.resolve({ q: "a b", page: "2" }) }),
    );
    const userInput2 = screen.getByLabelText("Kullanıcı ara") as HTMLInputElement;
    expect(userInput2.value).toBe("a b");
    expect(new FormData(userInput2.closest("form")!).get("q")).toBe("a b");
  });

  it("handles repeated URL parameters deterministically using the first value", async () => {
    mocks.getCanonicalSeedEntries.mockResolvedValue([[], 60]);
    render(
      await SeedVisibilityPage({
        searchParams: Promise.resolve({ q: "ffi b", scope: ["topic", "topic"] }),
      }),
    );
    expect(mocks.getCanonicalSeedEntries).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      { query: "ffi b", topicOnly: true, skip: 0, take: 20 },
    );
    expect(screen.getByRole("link", { name: "Sonraki sayfa" })).toHaveAttribute(
      "href",
      "?q=ffi+b&scope=topic&page=2",
    );

    cleanup();
    render(
      await SeedVisibilityPage({
        searchParams: Promise.resolve({ q: "ffi b", scope: ["all", "topic"] }),
      }),
    );
    expect(mocks.getCanonicalSeedEntries).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      { query: "ffi b", skip: 0, take: 20 },
    );

    cleanup();
    render(
      await SeedVisibilityPage({
        searchParams: Promise.resolve({ q: ["foo", "bar"], scope: "topic", page: ["2", "3"] }),
      }),
    );
    expect(mocks.getCanonicalSeedEntries).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      { query: "foo", topicOnly: true, skip: 20, take: 20 },
    );
    expect((screen.getByLabelText("Başlık, entry veya yazar ara") as HTMLInputElement).value).toBe(
      "foo",
    );
    expect(screen.getByRole("link", { name: "Sonraki sayfa" })).toHaveAttribute(
      "href",
      "?q=foo&scope=topic&page=3",
    );

    cleanup();
    mocks.getModerationTopics.mockResolvedValue([[], 60]);
    render(
      await ModerationTopicsPage({
        searchParams: Promise.resolve({ q: ["foo", "bar"], page: ["2", "3"] }),
      }),
    );
    expect(mocks.getModerationTopics).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      { query: "foo", skip: 20, take: 20 },
    );

    cleanup();
    mocks.getModerationUsers.mockResolvedValue([[], 60]);
    render(
      await ModerationUsersPage({
        searchParams: Promise.resolve({ q: ["foo", "bar"], page: ["2", "3"] }),
      }),
    );
    expect(mocks.getModerationUsers).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      { query: "foo", skip: 20, take: 20 },
    );
  });
});
