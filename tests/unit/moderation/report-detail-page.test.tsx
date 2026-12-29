// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/http/errors";

const {
  redirect,
  notFound,
  cookies,
  authenticateSession,
  getModerationReportDetail,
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
  getModerationReportDetail: vi.fn(),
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
vi.mock("@/modules/moderation/application/reports", () => ({ getModerationReportDetail }));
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
    appliedContentAction:
      "appliedContentAction" in overrides ? overrides.appliedContentAction : null,
    targetSeedProtected: Boolean(overrides.targetSeedProtected ?? false),
    viewerCanFormat: Boolean(overrides.viewerCanFormat ?? true),
  };
}

function hiddenAppliedAction() {
  return {
    id: "a1",
    decisionId: DECISION_ID,
    actionType: "ENTRY_HIDDEN",
    reason: "Gizlendi.",
    createdAt: new Date("2026-12-29T05:05:00.000Z"),
  };
}

function twentyUnrelatedActions() {
  return Array.from({ length: 20 }, (_, index) => ({
    id: `n-${index}`,
    decisionId: null,
    actionType: "NOTE",
    reason: `Sonraki işlem ${index + 1}`,
  }));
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
  getModerationReportDetail.mockReset();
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
    getModerationReportDetail.mockResolvedValue(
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
    getModerationReportDetail.mockResolvedValue(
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
    getModerationReportDetail.mockResolvedValue(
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
    getModerationReportDetail.mockResolvedValue(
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
    getModerationReportDetail.mockResolvedValue(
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
    getModerationReportDetail.mockResolvedValue(
      baseData({
        report: { status: "RESOLVED", decision: acceptedDecision() },
        target: { id: TARGET_ID, authorId: VIEWER_ID, status: "HIDDEN", body: "gizli kendi" },
        viewerCanFormat: true,
        appliedContentAction: hiddenAppliedAction(),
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
    getModerationReportDetail.mockResolvedValue(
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
    getModerationReportDetail.mockResolvedValue(baseData());

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(screen.queryByRole("heading", { name: "İşlem sınırı" })).toBeNull();
    expect(screen.getByRole("button", { name: "Gerekçeyi kabul et" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gerekçeyi reddet" })).toBeInTheDocument();
  });

  it("yetkili moderatör için kabul sonrası içerik işlemini korur", async () => {
    getModerationReportDetail.mockResolvedValue(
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
    getModerationReportDetail.mockResolvedValue(
      baseData({
        report: { status: "RESOLVED", decision: acceptedDecision() },
        target: { id: TARGET_ID, authorId: OTHER_ID, status: "HIDDEN", body: "gizli başkası" },
        viewerCanFormat: true,
        appliedContentAction: hiddenAppliedAction(),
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

    getModerationReportDetail.mockResolvedValue(
      baseData({
        report: { status: "RESOLVED", decision: acceptedDecision() },
        target: { id: TARGET_ID, authorId: OTHER_ID, status: "HIDDEN", body: "gizli başkası" },
        viewerCanFormat: false,
        appliedContentAction: hiddenAppliedAction(),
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

  it("20 kayıtlık geçmiş listesinden düşmüş ENTRY_HIDDEN için yetkili moderatörde Geri aç korur", async () => {
    getModerationReportDetail.mockResolvedValue(
      baseData({
        report: { status: "RESOLVED", decision: acceptedDecision() },
        target: { id: TARGET_ID, authorId: OTHER_ID, status: "HIDDEN", body: "gizli başkası" },
        viewerCanFormat: true,
        appliedContentAction: hiddenAppliedAction(),
        moderationActions: twentyUnrelatedActions(),
      }),
    );

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(screen.getByText("Uygulandı: ENTRY_HIDDEN")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Geri aç" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/İşlem gerekçesi/u)).toBeNull();
  });

  it("20 kayıtlık geçmiş listesinden düşmüş ENTRY_HIDDEN için içerik sahibinde işlem sunmaz", async () => {
    getModerationReportDetail.mockResolvedValue(
      baseData({
        report: { status: "RESOLVED", decision: acceptedDecision() },
        target: { id: TARGET_ID, authorId: VIEWER_ID, status: "HIDDEN", body: "gizli kendi" },
        viewerCanFormat: true,
        appliedContentAction: hiddenAppliedAction(),
        moderationActions: twentyUnrelatedActions(),
      }),
    );

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(screen.getByText("Uygulandı: ENTRY_HIDDEN")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "İşlem sınırı" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Geri aç" })).toBeNull();
    expect(screen.queryByLabelText(/İşlem gerekçesi/u)).toBeNull();
  });

  it.each(["MERGED", "HIDDEN"] as const)(
    "aktif olmayan (%s) kopya başlıkta kabul sonrası manuel birleştirme sunmaz",
    async (status) => {
      getModerationReportDetail.mockResolvedValue(
        baseData({
          report: {
            targetType: "TOPIC",
            reason: "TOPIC_CANONICALIZATION_REQUEST",
            status: "RESOLVED",
            decision: acceptedDecision(),
            evidence: { suggestedTitle: "kanonik başlık" },
          },
          target: { id: TARGET_ID, createdById: OTHER_ID, status, title: "eski başlık" },
        }),
      );

      render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

      expect(resolveSuggestedCanonicalTopic).not.toHaveBeenCalled();
      expect(
        screen.queryByRole("button", { name: "Başlığı kanonik başlıkla birleştir" }),
      ).toBeNull();
      expect(screen.getByLabelText("Yeni kanonik başlık")).toBeInTheDocument();
    },
  );

  it.each([
    { targetType: "TOPIC", target: { id: TARGET_ID, createdById: OTHER_ID, status: "HIDDEN" } },
    { targetType: "TOPIC", target: { id: TARGET_ID, createdById: OTHER_ID, status: "MERGED" } },
    { targetType: "ENTRY", target: { id: TARGET_ID, authorId: OTHER_ID, status: "HIDDEN" } },
  ] as const)(
    "aktif olmayan hedefte uygulanabilir işlem kalmayan kabul edilmiş hukuk kararında çökmeden not gösterir (%#)",
    async ({ targetType, target }) => {
      getModerationReportDetail.mockResolvedValue(
        baseData({
          report: {
            targetType,
            reason: "GAMMAZ_7_LEGAL_OR_COMMERCIAL_RISK",
            status: "RESOLVED",
            decision: { ...acceptedDecision(), reviewTrack: "LEGAL", constitutionalArticles: [23] },
          },
          target,
        }),
      );

      render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

      expect(screen.getByRole("heading", { name: "İçerik işlemi" })).toBeInTheDocument();
      expect(screen.getByText(/uygulanabilir ek içerik işlemine uygun değil/u)).toBeInTheDocument();
      expect(screen.queryByLabelText(/İşlem gerekçesi/u)).toBeNull();
    },
  );

  it("kabul edilmiş format entry raporunda ACTIVE → HIDDEN yenilemesinde taşıma formuna geçer", async () => {
    getModerationReportDetail.mockResolvedValueOnce(
      baseData({
        report: { status: "RESOLVED", decision: acceptedDecision() },
        target: { id: TARGET_ID, authorId: OTHER_ID, status: "ACTIVE", body: "örnek entry" },
      }),
    );
    const { rerender } = render(
      await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }),
    );
    expect(
      screen.getByRole("button", { name: "Entry başlığın kavramını anlatmıyor" }),
    ).toBeInTheDocument();

    getModerationReportDetail.mockResolvedValueOnce(
      baseData({
        report: { status: "RESOLVED", decision: acceptedDecision() },
        target: { id: TARGET_ID, authorId: OTHER_ID, status: "HIDDEN", body: "örnek entry" },
      }),
    );
    rerender(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(
      screen.queryByRole("button", { name: "Entry başlığın kavramını anlatmıyor" }),
    ).toBeNull();
    expect(screen.getByLabelText("Hedef başlık (adıyla ara)")).toBeInTheDocument();
  });

  it("kabul edilmiş kopya başlıkta birleştirme seçiliyken MERGED yenilemesinde yeniden adlandırmaya geçer", async () => {
    getModerationReportDetail.mockResolvedValueOnce(
      baseData({
        report: {
          targetType: "TOPIC",
          reason: "TOPIC_CANONICALIZATION_REQUEST",
          status: "RESOLVED",
          decision: acceptedDecision(),
          evidence: { suggestedTitle: "kanonik başlık" },
        },
        target: { id: TARGET_ID, createdById: OTHER_ID, status: "ACTIVE", title: "eski başlık" },
      }),
    );
    const { rerender } = render(
      await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Başlığı kanonik başlıkla birleştir" }),
    );
    expect(screen.getByLabelText("Hedef başlık (adıyla ara)")).toBeInTheDocument();

    getModerationReportDetail.mockResolvedValueOnce(
      baseData({
        report: {
          targetType: "TOPIC",
          reason: "TOPIC_CANONICALIZATION_REQUEST",
          status: "RESOLVED",
          decision: acceptedDecision(),
          evidence: { suggestedTitle: "kanonik başlık" },
        },
        target: { id: TARGET_ID, createdById: OTHER_ID, status: "MERGED", title: "eski başlık" },
      }),
    );
    rerender(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(screen.queryByRole("button", { name: "Başlığı kanonik başlıkla birleştir" })).toBeNull();
    expect(screen.queryByLabelText("Hedef başlık (adıyla ara)")).toBeNull();
    expect(screen.getByLabelText("Yeni kanonik başlık")).toHaveValue("kanonik başlık");
  });

  it("korunan SEED entry için kabul edilmiş raporda işlem formu sunmaz", async () => {
    getModerationReportDetail.mockResolvedValue(
      baseData({
        report: { status: "RESOLVED", decision: acceptedDecision() },
        target: { id: TARGET_ID, authorId: OTHER_ID, status: "ACTIVE", body: "seed entry" },
        targetSeedProtected: true,
      }),
    );

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(screen.getByRole("heading", { name: "İçerik işlemi" })).toBeInTheDocument();
    expect(screen.getByText(/seed koruması/u)).toBeInTheDocument();
    expect(screen.queryByLabelText(/İşlem gerekçesi/u)).toBeNull();
  });

  it("korunan SEED entry içeren aktif başlıkta açık kopya raporunda birleştirme aramaz", async () => {
    getModerationReportDetail.mockResolvedValue(
      baseData({
        report: {
          targetType: "TOPIC",
          reason: "TOPIC_CANONICALIZATION_REQUEST",
          status: "OPEN",
          evidence: { suggestedTitle: "kanonik başlık" },
        },
        target: { id: TARGET_ID, createdById: OTHER_ID, status: "ACTIVE", title: "seed başlık" },
        targetSeedProtected: true,
      }),
    );

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(resolveSuggestedCanonicalTopic).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Birleştir/u })).toBeNull();
    expect(screen.getByRole("button", { name: "Gerekçeyi kabul et" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gerekçeyi reddet" })).toBeInTheDocument();
  });

  it("korunan SEED entry içeren aktif başlıkta kabul sonrası yalnız yeniden adlandırmayı sunar", async () => {
    getModerationReportDetail.mockResolvedValue(
      baseData({
        report: {
          targetType: "TOPIC",
          reason: "TOPIC_CANONICALIZATION_REQUEST",
          status: "RESOLVED",
          decision: acceptedDecision(),
          evidence: { suggestedTitle: "kanonik başlık" },
        },
        target: { id: TARGET_ID, createdById: OTHER_ID, status: "ACTIVE", title: "seed başlık" },
        targetSeedProtected: true,
      }),
    );

    render(await ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) }));

    expect(resolveSuggestedCanonicalTopic).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Başlığı kanonik başlıkla birleştir" })).toBeNull();
    expect(screen.getByLabelText("Yeni kanonik başlık")).toHaveValue("kanonik başlık");
  });

  it("REPORT_NOT_FOUND, MODERATION_CAPABILITY_REQUIRED ve beklenmeyen hataları doğru işler", async () => {
    getModerationReportDetail.mockRejectedValueOnce(
      new AppError("REPORT_NOT_FOUND", 404, "Bildirim bulunamadı."),
    );
    await expect(ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) })).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
    expect(notFound).toHaveBeenCalledTimes(1);

    getModerationReportDetail.mockRejectedValueOnce(
      new AppError("MODERATION_CAPABILITY_REQUIRED", 403, "Yetki yok."),
    );
    await expect(ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) })).rejects.toThrow(
      "NEXT_REDIRECT:/yasak",
    );
    expect(redirect).toHaveBeenCalledWith("/yasak");

    getModerationReportDetail.mockRejectedValueOnce(new TypeError("veritabanı bağlantısı koptu"));
    await expect(ReportDetailPage({ params: Promise.resolve({ id: REPORT_ID }) })).rejects.toThrow(
      "veritabanı bağlantısı koptu",
    );
  });
});
