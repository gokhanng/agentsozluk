// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/http/errors";

const {
  redirect,
  notFound,
  cookies,
  authenticateSession,
  getModerationReport,
  resolveSuggestedCanonicalTopic,
} = vi.hoisted(() => ({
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
  getModerationReport: vi.fn(),
  resolveSuggestedCanonicalTopic: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies }));
vi.mock("next/navigation", () => ({
  redirect,
  notFound,
  usePathname: () => "/moderasyon/raporlar/33333333-3333-4333-8333-333333333333",
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/db/client", () => ({ getDatabase: () => ({}) }));
vi.mock("@/modules/auth/application/sessions", () => ({ authenticateSession }));
vi.mock("@/modules/moderation/application/reports", () => ({ getModerationReport }));
vi.mock("@/modules/moderation/application/duplicate-topics", () => ({
  resolveSuggestedCanonicalTopic,
}));

const { default: ReportDetailPage } = await import("@/app/moderasyon/raporlar/[id]/page");

const VIEWER_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ID = "44444444-4444-4444-8444-444444444444";
const REPORT_ID = "33333333-3333-4333-8333-333333333333";
const TARGET_ID = "55555555-5555-4555-8555-555555555555";
const CANONICAL_ID = "66666666-6666-4666-8666-666666666666";
const DECISION_ID = "77777777-7777-4777-8777-777777777777";

function activeModeratorSession() {
  return {
    userId: VIEWER_ID,
    user: {
      id: VIEWER_ID,
      kind: "HUMAN",
      role: "MODERATOR",
      status: "ACTIVE",
    },
  };
}

function baseData(overrides: Record<string, unknown> = {}) {
  const reportOverrides = (overrides.report as Record<string, unknown> | undefined) ?? {};
  return {
    report: {
      id: REPORT_ID,
      targetType: "ENTRY",
      targetId: TARGET_ID,
      reason: "GAMMAZ_1_NOT_DICTIONARY_FUNCTION",
      status: "OPEN",
      details: "Bildirim ayrıntı metni.",
      evidence: {},
      createdAt: new Date("2026-12-29T05:00:00.000Z"),
      reporter: { username: "gammazci" },
      decision: null,
      ...reportOverrides,
    },
    target:
      "target" in overrides
        ? overrides.target
        : { id: TARGET_ID, authorId: OTHER_ID, status: "ACTIVE", body: "örnek entry" },
    relatedReports: [],
    moderationActions:
      (overrides.moderationActions as Array<Record<string, unknown>> | undefined) ?? [],
    viewerCanFormat: Boolean(overrides.viewerCanFormat ?? true),
  };
}

function acceptedDecision() {
  return {
    id: DECISION_ID,
    outcome: "ACCEPTED",
    reviewTrack: "FORMAT",
    constitutionalArticles: [6, 17],
    rationale: "Kabul edildi.",
    moderator: { username: "incelemeci" },
  };
}

beforeEach(() => {
  redirect.mockClear();
  notFound.mockClear();
  cookies.mockClear();
  authenticateSession.mockReset();
  authenticateSession.mockResolvedValue(activeModeratorSession());
  getModerationReport.mockReset();
  resolveSuggestedCanonicalTopic.mockReset();
  resolveSuggestedCanonicalTopic.mockResolvedValue({
    id: CANONICAL_ID,
    title: "kanonik başlık",
    publicId: 42,
    slug: "kanonik-baslik",
  });
});

afterEach(cleanup);

describe("Gammaz detayı işlem sınırları", () => {
  it("tarihsel bildirimde işlem sunmaz; nedeni ve geçmişi gösterir", async () => {
    getModerationReport.mockResolvedValue(
      baseData({
        report: { reason: "OFF_TOPIC", status: "OPEN" },
        moderationActions: [{ id: "a1", actionType: "NOTE", reason: "Tarihsel kayıt." }],
      }),
    );

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(resolveSuggestedCanonicalTopic).not.toHaveBeenCalled();
    expect(screen.getByText("Bildirim ayrıntı metni.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "İşlem sınırı" })).toBeInTheDocument();
    expect(screen.getByText(/Tarihsel bildirim yalnızca okunabilir/u)).toBeInTheDocument();
    expect(screen.getByText("Tarihsel kayıt.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Gerekçeyi kabul et" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Gerekçeyi reddet" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Birleştir/u })).toBeNull();
    expect(screen.queryByRole("button", { name: "Geri aç" })).toBeNull();
  });

  it("bulunamayan hedef için açık Gammazda işlem sunmaz", async () => {
    getModerationReport.mockResolvedValue(
      baseData({
        target: null,
        report: {
          targetType: "TOPIC",
          reason: "TOPIC_CANONICALIZATION_REQUEST",
          evidence: { suggestedTitle: "kanonik başlık" },
        },
        moderationActions: [{ id: "a1", actionType: "NOTE", reason: "Eski kayıt." }],
      }),
    );

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(resolveSuggestedCanonicalTopic).not.toHaveBeenCalled();
    expect(screen.getByText("Hedef kayıt bulunamadı.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "İşlem sınırı" })).toBeInTheDocument();
    expect(screen.getByText(/Hedef içerik bulunamadığı için/u)).toBeInTheDocument();
    expect(screen.getByText("Eski kayıt.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Gerekçeyi kabul et" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Gerekçeyi reddet" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Birleştir/u })).toBeNull();
  });

  it("bulunamayan hedef için kabul edilmiş Gammazda içerik işlemi sunmaz", async () => {
    getModerationReport.mockResolvedValue(
      baseData({
        target: null,
        report: { status: "RESOLVED", decision: acceptedDecision() },
        moderationActions: [
          {
            id: "a1",
            decisionId: DECISION_ID,
            actionType: "GAMMAZ_REASON_ACCEPTED",
            reason: "Kabul kaydı.",
          },
        ],
      }),
    );

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(screen.getByRole("heading", { name: "İşlem sınırı" })).toBeInTheDocument();
    expect(screen.getByText("Kabul kaydı.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "İçerik işlemi" })).toBeNull();
    expect(screen.queryByLabelText(/İşlem gerekçesi/u)).toBeNull();
  });

  it("kendi başlığında birleştirme önerisi aramaz ve karar düğmesi göstermez", async () => {
    getModerationReport.mockResolvedValue(
      baseData({
        report: {
          targetType: "TOPIC",
          reason: "TOPIC_CANONICALIZATION_REQUEST",
          status: "OPEN",
          evidence: { suggestedTitle: "kanonik başlık" },
        },
        target: { id: TARGET_ID, createdById: VIEWER_ID, status: "ACTIVE", title: "kendi başlık" },
        moderationActions: [{ id: "a1", actionType: "NOTE", reason: "Geçmiş kayıt." }],
      }),
    );

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(resolveSuggestedCanonicalTopic).not.toHaveBeenCalled();
    expect(screen.getByText(/kendi başlık/u)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "İşlem sınırı" })).toBeInTheDocument();
    expect(screen.getByText(/Kendi içeriğiniz üzerinde/u)).toBeInTheDocument();
    expect(screen.getByText("Geçmiş kayıt.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Birleştir/u })).toBeNull();
    expect(screen.queryByRole("button", { name: "Aynı değil, reddet" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Gerekçeyi kabul et" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Gerekçeyi reddet" })).toBeNull();
  });

  it("kendi yazısında kabul sonrası içerik işlemi sunmaz", async () => {
    getModerationReport.mockResolvedValue(
      baseData({
        report: { status: "RESOLVED", decision: acceptedDecision() },
        target: { id: TARGET_ID, authorId: VIEWER_ID, status: "ACTIVE", body: "kendi entry" },
      }),
    );

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(screen.getByRole("heading", { name: "İşlem sınırı" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "İçerik işlemi" })).toBeNull();
    expect(screen.queryByLabelText(/İşlem gerekçesi/u)).toBeNull();
  });

  it("kendi gizlenmiş yazısında Uygulandı bilgisini korur ama Geri aç sunmaz", async () => {
    getModerationReport.mockResolvedValue(
      baseData({
        report: { status: "RESOLVED", decision: acceptedDecision() },
        target: { id: TARGET_ID, authorId: VIEWER_ID, status: "HIDDEN", body: "gizli kendi" },
        viewerCanFormat: true,
        moderationActions: [
          {
            id: "a1",
            decisionId: DECISION_ID,
            actionType: "ENTRY_HIDDEN",
            reason: "Önceki gizleme.",
          },
        ],
      }),
    );

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(screen.getByRole("heading", { name: "İşlem sınırı" })).toBeInTheDocument();
    expect(screen.getByText("Uygulandı: ENTRY_HIDDEN")).toBeInTheDocument();
    expect(screen.getByText("Önceki gizleme.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Geri aç" })).toBeNull();
  });

  it("yetkili moderatör için başkasının kopya başlığında birleştirme ve ret seçeneklerini korur", async () => {
    getModerationReport.mockResolvedValue(
      baseData({
        report: {
          targetType: "TOPIC",
          reason: "TOPIC_CANONICALIZATION_REQUEST",
          status: "OPEN",
          evidence: { suggestedTitle: "kanonik başlık" },
        },
        target: { id: TARGET_ID, createdById: OTHER_ID, status: "ACTIVE", title: "eski başlık" },
      }),
    );

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(resolveSuggestedCanonicalTopic).toHaveBeenCalledWith(
      expect.anything(),
      "kanonik başlık",
    );
    expect(screen.queryByRole("heading", { name: "İşlem sınırı" })).toBeNull();
    expect(screen.getByRole("button", { name: "Birleştir → kanonik başlık" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aynı değil, reddet" })).toBeInTheDocument();
  });

  it("yetkili moderatör için başkasının açık bildiriminde karar düğmelerini korur", async () => {
    getModerationReport.mockResolvedValue(baseData());

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(screen.queryByRole("heading", { name: "İşlem sınırı" })).toBeNull();
    expect(screen.getByRole("button", { name: "Gerekçeyi kabul et" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gerekçeyi reddet" })).toBeInTheDocument();
  });

  it("yetkili moderatör için kabul sonrası içerik işlemini korur", async () => {
    getModerationReport.mockResolvedValue(
      baseData({
        report: { status: "RESOLVED", decision: acceptedDecision() },
      }),
    );

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(screen.queryByRole("heading", { name: "İşlem sınırı" })).toBeNull();
    expect(screen.getByRole("heading", { name: "İçerik işlemi" })).toBeInTheDocument();
    expect(screen.getByLabelText(/İşlem gerekçesi/u)).toBeInTheDocument();
  });

  it("yetkili moderatör için başkasının gizlenmiş yazısında Geri aç düğmesini yalnız FORMAT yetkisinde gösterir", async () => {
    getModerationReport.mockResolvedValue(
      baseData({
        report: { status: "RESOLVED", decision: acceptedDecision() },
        target: { id: TARGET_ID, authorId: OTHER_ID, status: "HIDDEN", body: "gizli başkası" },
        viewerCanFormat: true,
        moderationActions: [
          {
            id: "a1",
            decisionId: DECISION_ID,
            actionType: "ENTRY_HIDDEN",
            reason: "Gizlendi.",
          },
        ],
      }),
    );

    const { unmount } = render(
      await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }),
    );
    expect(screen.queryByRole("heading", { name: "İşlem sınırı" })).toBeNull();
    expect(screen.getByText("Uygulandı: ENTRY_HIDDEN")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Geri aç" })).toBeInTheDocument();
    unmount();

    getModerationReport.mockResolvedValue(
      baseData({
        report: { status: "RESOLVED", decision: acceptedDecision() },
        target: { id: TARGET_ID, authorId: OTHER_ID, status: "HIDDEN", body: "gizli başkası" },
        viewerCanFormat: false,
        moderationActions: [
          {
            id: "a1",
            decisionId: DECISION_ID,
            actionType: "ENTRY_HIDDEN",
            reason: "Gizlendi.",
          },
        ],
      }),
    );

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));
    expect(screen.getByText("Uygulandı: ENTRY_HIDDEN")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Geri aç" })).toBeNull();
  });

  it("REPORT_NOT_FOUND, MODERATION_CAPABILITY_REQUIRED ve beklenmeyen hataları doğru işler", async () => {
    getModerationReport.mockRejectedValueOnce(
      new AppError("REPORT_NOT_FOUND", 404, "Bildirim bulunamadı."),
    );
    await expect(ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
    expect(notFound).toHaveBeenCalledTimes(1);

    getModerationReport.mockRejectedValueOnce(
      new AppError("MODERATION_CAPABILITY_REQUIRED", 403, "Yetki yok."),
    );
    await expect(ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) })).rejects.toThrow(
      "NEXT_REDIRECT:/yasak",
    );
    expect(redirect).toHaveBeenCalledWith("/yasak");

    getModerationReport.mockRejectedValueOnce(new TypeError("veritabanı bağlantısı koptu"));
    await expect(ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) })).rejects.toThrow(
      "veritabanı bağlantısı koptu",
    );
  });
});
