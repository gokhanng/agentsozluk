// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/http/errors";

const { redirect, notFound, cookies, authenticateSession, getModerationReportQueue } = vi.hoisted(
  () => ({
    redirect: vi.fn((path: string): never => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    }),
    notFound: vi.fn((): never => {
      throw new Error("NEXT_NOT_FOUND");
    }),
    cookies: vi.fn(async () => ({
      get: () => ({ value: "test-session-token" }),
    })),
    authenticateSession: vi.fn(),
    getModerationReportQueue: vi.fn(),
  }),
);

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies }));
vi.mock("next/navigation", () => ({
  redirect,
  notFound,
  usePathname: () => "/moderasyon/raporlar",
}));
vi.mock("@/lib/db/client", () => ({ getDatabase: () => ({}) }));
vi.mock("@/modules/auth/application/sessions", () => ({ authenticateSession }));
vi.mock("@/modules/moderation/application/reports", () => ({ getModerationReportQueue }));

const { default: ReportsPage } = await import("@/app/moderasyon/raporlar/page");

function activeModeratorSession() {
  return {
    userId: "22222222-2222-4222-8222-222222222222",
    user: {
      id: "22222222-2222-4222-8222-222222222222",
      kind: "HUMAN",
      role: "MODERATOR",
      status: "ACTIVE",
    },
  };
}

function sampleReport(overrides: Record<string, unknown> = {}) {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    targetType: "TOPIC",
    reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK",
    status: "OPEN",
    reporter: { username: "gammazci" },
    createdAt: new Date("2026-12-29T05:00:00.000Z"),
    decision: null,
    ...overrides,
  };
}

beforeEach(() => {
  redirect.mockClear();
  notFound.mockClear();
  cookies.mockClear();
  authenticateSession.mockReset();
  authenticateSession.mockResolvedValue(activeModeratorSession());
  getModerationReportQueue.mockReset();
});

afterEach(cleanup);

describe("Gammazlar kuyruğu sayfası", () => {
  it("yalnız hukuk yetkisinde track parametresi olmadan hukuk kuyruğunu açar", async () => {
    getModerationReportQueue.mockResolvedValue({
      track: "LEGAL",
      availableTracks: ["LEGAL"],
      reports: [sampleReport()],
      totalItems: 25,
    });

    const { container } = render(await ReportsPage({ searchParams: Promise.resolve({}) }));

    expect(redirect).not.toHaveBeenCalled();
    expect(getModerationReportQueue).toHaveBeenCalledTimes(1);
    const callInput = getModerationReportQueue.mock.calls[0]?.[2];
    expect(callInput).toEqual({ status: "OPEN", skip: 0, take: 20 });
    expect("reviewTrack" in callInput).toBe(false);

    const queueNav = screen.getByRole("navigation", { name: "Moderasyon kuyruğu" });
    const legalLink = within(queueNav).getByRole("link", { name: "Hukuk ve platform güvenliği" });
    expect(legalLink).toHaveAttribute("aria-current", "page");
    expect(
      within(queueNav).queryByRole("link", { name: "Sözlük formatı" }),
    ).not.toBeInTheDocument();

    const hiddenTrack = container.querySelector('input[type="hidden"][name="track"]');
    expect(hiddenTrack).toHaveValue("LEGAL");
    expect(container.querySelector('a[href="?track=LEGAL&status=OPEN&page=2"]')).not.toBeNull();
    expect(screen.getAllByText("@gammazci").length).toBeGreaterThan(0);
  });

  it("yalnız hukuk yetkisinde açıkça seçilen FORMAT hattını /yasak sayfasına yönlendirir", async () => {
    getModerationReportQueue.mockRejectedValue(
      new AppError(
        "MODERATION_CAPABILITY_REQUIRED",
        403,
        "Bu işlem için gereken moderasyon yetkiniz yok.",
      ),
    );

    await expect(
      ReportsPage({ searchParams: Promise.resolve({ track: "FORMAT" }) }),
    ).rejects.toThrow("NEXT_REDIRECT:/yasak");

    expect(getModerationReportQueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ status: "OPEN", reviewTrack: "FORMAT", skip: 0, take: 20 }),
    );
    expect(redirect).toHaveBeenCalledWith("/yasak");
  });

  it("yalnız format yetkisinde track parametresi olmadan format kuyruğunu açar", async () => {
    getModerationReportQueue.mockResolvedValue({
      track: "FORMAT",
      availableTracks: ["FORMAT"],
      reports: [sampleReport({ reason: "TOPIC_CANONICALIZATION_REQUEST" })],
      totalItems: 25,
    });

    const { container } = render(await ReportsPage({ searchParams: Promise.resolve({}) }));

    expect(redirect).not.toHaveBeenCalled();
    const callInput = getModerationReportQueue.mock.calls[0]?.[2];
    expect(callInput).toEqual({ status: "OPEN", skip: 0, take: 20 });
    expect("reviewTrack" in callInput).toBe(false);

    const queueNav = screen.getByRole("navigation", { name: "Moderasyon kuyruğu" });
    const formatLink = within(queueNav).getByRole("link", { name: "Sözlük formatı" });
    expect(formatLink).toHaveAttribute("aria-current", "page");
    expect(
      within(queueNav).queryByRole("link", { name: "Hukuk ve platform güvenliği" }),
    ).not.toBeInTheDocument();

    const hiddenTrack = container.querySelector('input[type="hidden"][name="track"]');
    expect(hiddenTrack).toHaveValue("FORMAT");
    expect(container.querySelector('a[href="?track=FORMAT&status=OPEN&page=2"]')).not.toBeNull();
  });

  it("yalnız format yetkisinde açıkça seçilen LEGAL hattını /yasak sayfasına yönlendirir", async () => {
    getModerationReportQueue.mockRejectedValue(
      new AppError(
        "MODERATION_CAPABILITY_REQUIRED",
        403,
        "Bu işlem için gereken moderasyon yetkiniz yok.",
      ),
    );

    await expect(
      ReportsPage({ searchParams: Promise.resolve({ track: "LEGAL" }) }),
    ).rejects.toThrow("NEXT_REDIRECT:/yasak");

    expect(getModerationReportQueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ status: "OPEN", reviewTrack: "LEGAL", skip: 0, take: 20 }),
    );
    expect(redirect).toHaveBeenCalledWith("/yasak");
  });

  it("iki yetkide de varsayılan olarak FORMAT açar ve iki kuyruk sekmesini de gösterir", async () => {
    getModerationReportQueue.mockResolvedValue({
      track: "FORMAT",
      availableTracks: ["FORMAT", "LEGAL"],
      reports: [sampleReport({ reason: "TOPIC_CANONICALIZATION_REQUEST" })],
      totalItems: 25,
    });

    const { container } = render(await ReportsPage({ searchParams: Promise.resolve({}) }));

    const queueNav = screen.getByRole("navigation", { name: "Moderasyon kuyruğu" });
    expect(within(queueNav).getByRole("link", { name: "Sözlük formatı" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      within(queueNav).getByRole("link", { name: "Hukuk ve platform güvenliği" }),
    ).not.toHaveAttribute("aria-current");
    expect(container.querySelector('input[type="hidden"][name="track"]')).toHaveValue("FORMAT");
    expect(container.querySelector('a[href="?track=FORMAT&status=OPEN&page=2"]')).not.toBeNull();
  });

  it("iki yetkide açık LEGAL ve RESOLVED seçimini korur", async () => {
    getModerationReportQueue.mockResolvedValue({
      track: "LEGAL",
      availableTracks: ["FORMAT", "LEGAL"],
      reports: [sampleReport()],
      totalItems: 25,
    });

    const { container } = render(
      await ReportsPage({
        searchParams: Promise.resolve({ track: "LEGAL", status: "RESOLVED" }),
      }),
    );

    expect(getModerationReportQueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ status: "RESOLVED", reviewTrack: "LEGAL", skip: 0, take: 20 }),
    );
    const queueNav = screen.getByRole("navigation", { name: "Moderasyon kuyruğu" });
    expect(
      within(queueNav).getByRole("link", { name: "Hukuk ve platform güvenliği" }),
    ).toHaveAttribute("aria-current", "page");
    expect(within(queueNav).getByRole("link", { name: "Sözlük formatı" })).toBeInTheDocument();
    expect(container.querySelector('a[href="?track=LEGAL&status=RESOLVED&page=2"]')).not.toBeNull();
  });

  it("hiç inceleme yetkisi olmadığında /yasak sayfasına yönlendirir", async () => {
    getModerationReportQueue.mockRejectedValue(
      new AppError(
        "MODERATION_CAPABILITY_REQUIRED",
        403,
        "Bu işlem için gereken moderasyon yetkiniz yok.",
      ),
    );

    await expect(ReportsPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      "NEXT_REDIRECT:/yasak",
    );
    expect(redirect).toHaveBeenCalledWith("/yasak");
  });

  it.each([
    "",
    "format",
    "legal",
    "UNKNOWN",
    ["FORMAT", "LEGAL"],
    ["LEGAL", "FORMAT"],
    ["LEGAL", "LEGAL"],
  ])("geçersiz veya tekrarlı track parametresinde (%j) notFound çağırır", async (track) => {
    await expect(ReportsPage({ searchParams: Promise.resolve({ track }) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
    expect(notFound).toHaveBeenCalledTimes(1);
    expect(getModerationReportQueue).not.toHaveBeenCalled();
  });

  it("tekrarlı page ve status parametrelerini güvenli varsayılanlara indirger", async () => {
    getModerationReportQueue.mockResolvedValue({
      track: "LEGAL",
      availableTracks: ["LEGAL"],
      reports: [],
      totalItems: 0,
    });

    render(
      await ReportsPage({
        searchParams: Promise.resolve({ page: ["2", "3"], status: ["RESOLVED", "OPEN"] }),
      }),
    );

    expect(getModerationReportQueue).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      status: "OPEN",
      skip: 0,
      take: 20,
    });
  });

  it("beklenmeyen hataları yutmaz", async () => {
    getModerationReportQueue.mockRejectedValue(new TypeError("veritabanı bağlantısı koptu"));

    await expect(ReportsPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      "veritabanı bağlantısı koptu",
    );
    expect(redirect).not.toHaveBeenCalled();
  });
});
