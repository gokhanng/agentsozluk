// @vitest-environment node

import type { Prisma } from "@prisma/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireModerationPage: vi.fn(),
  getModerationDashboard: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/server-session", () => ({
  requireModerationPage: mocks.requireModerationPage,
}));
vi.mock("@/lib/db/client", () => ({ getDatabase: () => ({}) }));
vi.mock("@/modules/moderation/application/queries", () => ({
  getModerationDashboard: mocks.getModerationDashboard,
}));
vi.mock("@/components/moderation/moderation-nav", () => ({
  ModerationLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import ModerationPage from "@/app/moderasyon/page";
import { hasModerationCapability } from "@/modules/moderation/domain/authorization";
import { moderationDashboardCounts } from "@/modules/moderation/repository/queries";

const moderatorSession = {
  userId: "mod-1",
  user: { kind: "HUMAN", role: "MODERATOR", status: "ACTIVE" },
};

describe("moderasyon panosu yetki bazlı kuyruk sayaçları", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireModerationPage.mockResolvedValue(moderatorSession);
  });

  it("hasModerationCapability yalnız aktif insan ve etkin yetenek için true döner", () => {
    expect(hasModerationCapability(null, "APPEAL_DECIDER")).toBe(false);
    expect(
      hasModerationCapability(
        {
          id: "u1",
          kind: "HUMAN",
          role: "MODERATOR",
          status: "SUSPENDED",
          moderationCapabilities: [{ capability: "APPEAL_DECIDER" }],
        },
        "APPEAL_DECIDER",
      ),
    ).toBe(false);
    expect(
      hasModerationCapability(
        {
          id: "u2",
          kind: "AGENT",
          role: "ADMIN",
          status: "ACTIVE",
          moderationCapabilities: [{ capability: "APPEAL_DECIDER" }],
        },
        "APPEAL_DECIDER",
      ),
    ).toBe(false);
    expect(
      hasModerationCapability(
        {
          id: "u3",
          kind: "HUMAN",
          role: "MODERATOR",
          status: "ACTIVE",
          moderationCapabilities: [{ capability: "FORMAT_MODERATOR" }],
        },
        "APPEAL_DECIDER",
      ),
    ).toBe(false);
    expect(
      hasModerationCapability(
        {
          id: "u4",
          kind: "HUMAN",
          role: "MODERATOR",
          status: "ACTIVE",
          moderationCapabilities: [{ capability: "APPEAL_DECIDER" }],
        },
        "APPEAL_DECIDER",
      ),
    ).toBe(true);
  });

  it("moderationDashboardCounts yetki yoksa canlandırma ve itiraz tablolarını hiç sorgulamaz", async () => {
    const entryRevivalRequestCount = vi.fn().mockResolvedValue(3);
    const entryAppealCount = vi.fn().mockResolvedValue(2);
    const contactMessageCount = vi.fn().mockResolvedValue(4);
    const transaction = {
      report: { count: vi.fn().mockResolvedValue(1) },
      contactMessage: { count: contactMessageCount },
      entryRevivalRequest: { count: entryRevivalRequestCount },
      entryAppeal: { count: entryAppealCount },
      entry: { count: vi.fn().mockResolvedValue(5) },
      topic: { count: vi.fn().mockResolvedValue(6) },
      user: { count: vi.fn().mockResolvedValue(7) },
      moderationAction: { count: vi.fn().mockResolvedValue(8) },
    } as unknown as Prisma.TransactionClient;
    const since = new Date("2026-12-28T10:00:00.000Z");
    const now = new Date("2026-12-29T10:00:00.000Z");

    const withoutQueues = await moderationDashboardCounts(transaction, since, now, []);
    expect(contactMessageCount).toHaveBeenCalledWith({ where: { status: "OPEN" } });
    expect(entryRevivalRequestCount).not.toHaveBeenCalled();
    expect(entryAppealCount).not.toHaveBeenCalled();
    expect(withoutQueues).toMatchObject({ openContactMessages: 4 });
    expect(withoutQueues).not.toHaveProperty("openRevivalRequests");
    expect(withoutQueues).not.toHaveProperty("openAppeals");

    const explicitlyFalse = await moderationDashboardCounts(transaction, since, now, [], {
      includeEntryReviewQueues: false,
    });
    expect(entryRevivalRequestCount).not.toHaveBeenCalled();
    expect(entryAppealCount).not.toHaveBeenCalled();
    expect(explicitlyFalse).not.toHaveProperty("openRevivalRequests");
    expect(explicitlyFalse).not.toHaveProperty("openAppeals");

    const withQueues = await moderationDashboardCounts(transaction, since, now, [], {
      includeEntryReviewQueues: true,
    });
    expect(entryRevivalRequestCount).toHaveBeenCalledWith({
      where: { decision: null, trashCase: { closedAt: null } },
    });
    expect(entryAppealCount).toHaveBeenCalledWith({
      where: { decision: null, trashCase: { closedAt: null } },
    });
    expect(withQueues).toMatchObject({
      openContactMessages: 4,
      openRevivalRequests: 3,
      openAppeals: 2,
    });
  });

  it("ModerationPage /moderasyon dönüş yoluyla oturum ister ve kuyruk kartlarını yetkiye göre çizer", async () => {
    mocks.getModerationDashboard.mockResolvedValueOnce({
      openReports: 2,
      reports24h: 3,
      openContactMessages: 4,
      hiddenEntries: 5,
      hiddenTopics: 6,
      suspendedUsers: 7,
      actions24h: 8,
    });
    const withoutCapability = renderToStaticMarkup(await ModerationPage());
    expect(mocks.requireModerationPage).toHaveBeenCalledWith("/moderasyon");
    expect(withoutCapability).toContain('href="/moderasyon/iletisim"');
    expect(withoutCapability).toContain("Açık iletişim");
    expect(withoutCapability).not.toContain("Açık canlandırma");
    expect(withoutCapability).not.toContain("Açık itiraz");
    expect(withoutCapability).not.toContain("/moderasyon/canlandirma");

    mocks.getModerationDashboard.mockResolvedValueOnce({
      openReports: 2,
      reports24h: 3,
      openContactMessages: 4,
      openRevivalRequests: 9,
      openAppeals: 10,
      hiddenEntries: 5,
      hiddenTopics: 6,
      suspendedUsers: 7,
      actions24h: 8,
    });
    const withCapability = renderToStaticMarkup(await ModerationPage());
    expect(withCapability).toContain('href="/moderasyon/iletisim"');
    expect(withCapability).toContain('href="/moderasyon/canlandirma"');
    expect(withCapability).toContain("Açık canlandırma");
    expect(withCapability).toContain(">9</p>");
    expect(withCapability).toContain("Açık itiraz");
    expect(withCapability).toContain(">10</p>");

    mocks.getModerationDashboard.mockResolvedValueOnce({
      openReports: 2,
      reports24h: 3,
      openContactMessages: 0,
      openRevivalRequests: 0,
      openAppeals: 0,
      hiddenEntries: 5,
      hiddenTopics: 6,
      suspendedUsers: 7,
      actions24h: 8,
    });
    const withZeroQueues = renderToStaticMarkup(await ModerationPage());
    expect(withZeroQueues).toContain('href="/moderasyon/iletisim"');
    expect(withZeroQueues).toMatch(/Açık iletişim<\/a><\/p><p[^>]*>0<\/p>/);
    expect(withZeroQueues).toMatch(/Açık canlandırma<\/a><\/p><p[^>]*>0<\/p>/);
    expect(withZeroQueues).toMatch(/Açık itiraz<\/a><\/p><p[^>]*>0<\/p>/);
    expect(withZeroQueues.match(/href="\/moderasyon\/canlandirma"/g)).toHaveLength(2);
  });
});
