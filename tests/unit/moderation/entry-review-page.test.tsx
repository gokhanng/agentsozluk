// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { cookies, authenticateSession, listRevivalQueue, listAppealQueue } = vi.hoisted(() => ({
  cookies: vi.fn(async () => ({
    get: () => ({ value: "test-session-token" }),
  })),
  authenticateSession: vi.fn(),
  listRevivalQueue: vi.fn(),
  listAppealQueue: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((path: string): never => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  notFound: vi.fn((): never => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  usePathname: () => "/moderasyon/canlandirma",
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/db/client", () => ({ getDatabase: () => ({}) }));
vi.mock("@/modules/auth/application/sessions", () => ({ authenticateSession }));
vi.mock("@/modules/moderation/application/trash-appeal", () => ({
  listRevivalQueue,
  listAppealQueue,
}));

const { default: EntryReviewPage } = await import("@/app/moderasyon/canlandirma/page");

const VIEWER_ID = "22222222-2222-4222-8222-222222222222";
const TOPIC_A = {
  id: "11111111-1111-4111-8111-111111111111",
  publicId: 11,
  title: "İlk Vaka Başlığı",
  slug: "ilk-vaka-basligi",
  status: "MERGED",
};
const TOPIC_B = {
  id: "33333333-3333-4333-8333-333333333333",
  publicId: 22,
  title: "Güncel Dönüş Başlığı",
  slug: "guncel-donus-basligi",
  status: "ACTIVE",
};

beforeEach(() => {
  authenticateSession.mockResolvedValue({
    userId: VIEWER_ID,
    user: {
      id: VIEWER_ID,
      kind: "HUMAN",
      role: "MODERATOR",
      status: "ACTIVE",
    },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("EntryReviewPage historical vs destination topic display", () => {
  it("distinguishes active and hidden destination copy accurately in both revival and appeal confirm dialogs", async () => {
    const user = userEvent.setup();
    listRevivalQueue.mockResolvedValue({
      totalItems: 1,
      items: [
        {
          id: "44444444-4444-4444-8444-444444444444",
          createdAt: new Date("2026-12-29T08:00:00.000Z"),
          submittedBody: "Düzeltilmiş canlandırma metni burada yer alıyor.",
          requestedBy: { username: "yazar_bir" },
          trashCase: {
            source: "AUTHOR_DELETE",
            sourceReason: "Yazar tarafından silindi.",
            openedAt: new Date("2026-12-28T08:00:00.000Z"),
            topicId: TOPIC_A.id,
            topic: TOPIC_A,
          },
          entry: {
            id: "55555555-5555-4555-8555-555555555555",
            publicId: 501,
            topicId: TOPIC_B.id,
            body: "Düzeltilmiş canlandırma metni burada yer alıyor.",
            status: "DELETED",
            topic: { ...TOPIC_B, status: "HIDDEN" },
          },
          previousRevision: {
            id: "66666666-6666-4666-8666-666666666666",
            body: "Önceki entry metni.",
            createdAt: new Date("2026-12-28T08:00:00.000Z"),
          },
        },
      ],
    });
    listAppealQueue.mockResolvedValue({
      totalItems: 2,
      items: [
        {
          id: "77777777-7777-4777-8777-777777777777",
          createdAt: new Date("2026-12-29T09:00:00.000Z"),
          moderationReason: "Yazar tarafından silindi.",
          topicTitleSnapshot: "İlk Vaka Başlığı Snapshot",
          bodySnapshot: "İtiraza konu exact metin.",
          correction: "Düzeltme özeti.",
          defense: "Somut savunma özeti.",
          appellant: { username: "yazar_iki" },
          topic: TOPIC_A,
          entry: {
            id: "88888888-8888-4888-8888-888888888888",
            publicId: 502,
            topicId: TOPIC_B.id,
            status: "DELETED",
            topic: TOPIC_B,
          },
          trashCase: {
            source: "AUTHOR_DELETE",
            sourceReason: "Yazar tarafından silindi.",
            openedAt: new Date("2026-12-28T09:00:00.000Z"),
            topicId: TOPIC_A.id,
            topic: TOPIC_A,
          },
        },
        {
          id: "77777777-7777-4777-8777-777777777778",
          createdAt: new Date("2026-12-29T09:30:00.000Z"),
          moderationReason: "Yazar tarafından silindi.",
          topicTitleSnapshot: "İlk Vaka Başlığı",
          bodySnapshot: "Gizli dönüş itiraz metni.",
          correction: "Düzeltme özeti.",
          defense: "Somut savunma özeti.",
          appellant: { username: "yazar_gizli" },
          topic: TOPIC_A,
          entry: {
            id: "88888888-8888-4888-8888-888888888889",
            publicId: 504,
            topicId: TOPIC_B.id,
            status: "DELETED",
            topic: { ...TOPIC_B, status: "HIDDEN" },
          },
          trashCase: {
            source: "AUTHOR_DELETE",
            sourceReason: "Yazar tarafından silindi.",
            openedAt: new Date("2026-12-28T09:30:00.000Z"),
            topicId: TOPIC_A.id,
            topic: TOPIC_A,
          },
        },
      ],
    });

    const page = await EntryReviewPage({ searchParams: Promise.resolve({}) });
    render(page);

    const revivalArticle = screen.getByRole("link", { name: "#501" }).closest("article")!;
    expect(within(revivalArticle).getByText("İlk Vaka Başlığı (birleşmiş)")).toBeVisible();
    expect(
      within(revivalArticle).getByText(
        "Dönüş başlığı şu an gizli; kabul edilirse entry bu gizli başlık altında etkinleşir, ancak başlık yeniden açılana kadar herkese açık akışta görünmez.",
      ),
    ).toBeVisible();
    expect(
      within(revivalArticle).getAllByRole("link", { name: "Güncel Dönüş Başlığı" })[0],
    ).toHaveAttribute("href", "/baslik/guncel-donus-basligi--22");
    expect(
      within(revivalArticle).getByText(
        "Entry’nin güncel başlığı ilk vaka başlığından farklıdır; çöp ve itiraz kayıtları değiştirilmez ve ilk başlık kaydını korur.",
      ),
    ).toBeVisible();
    expect(revivalArticle).not.toHaveTextContent("güncel dönüş başlığında yayımlar");
    expect(revivalArticle).not.toHaveTextContent("public akışa döner");

    await user.click(within(revivalArticle).getByRole("button", { name: "Canlandır" }));
    const revivalDialog = screen.getByRole("alertdialog");
    expect(revivalDialog).toHaveTextContent(
      "Entry “Güncel Dönüş Başlığı” başlığında etkinleşir ve çöp vakası kapanır; başlık gizli kaldığı sürece herkese açık akışta görünmez.",
    );
    expect(revivalDialog).not.toHaveTextContent("public akışa döner");
    await user.click(within(revivalDialog).getByRole("button", { name: "Vazgeç" }));

    const activeAppealArticle = screen.getByRole("link", { name: "#502" }).closest("article")!;
    expect(
      within(activeAppealArticle).getByText("İlk Vaka Başlığı Snapshot (birleşmiş)"),
    ).toBeVisible();
    await user.click(within(activeAppealArticle).getByRole("button", { name: "İtirazı kabul et" }));
    const activeAppealDialog = screen.getByRole("alertdialog");
    expect(activeAppealDialog).toHaveTextContent(
      "Entry “Güncel Dönüş Başlığı” başlığındaki public akışa döner ve çöp vakası kapanır.",
    );
    await user.click(within(activeAppealDialog).getByRole("button", { name: "Vazgeç" }));

    const hiddenAppealArticle = screen.getByRole("link", { name: "#504" }).closest("article")!;
    expect(
      within(hiddenAppealArticle).getByText(
        "Entry’nin güncel başlığı ilk vaka başlığından farklıdır; çöp ve itiraz kayıtları değiştirilmez ve ilk başlık kaydını korur.",
      ),
    ).toBeVisible();
    expect(hiddenAppealArticle).not.toHaveTextContent("güncel dönüş başlığında yayımlar");
    expect(hiddenAppealArticle).not.toHaveTextContent("public akışa döner");
    await user.click(within(hiddenAppealArticle).getByRole("button", { name: "İtirazı kabul et" }));
    const hiddenAppealDialog = screen.getByRole("alertdialog");
    expect(hiddenAppealDialog).toHaveTextContent(
      "başlık gizli kaldığı sürece herkese açık akışta görünmez",
    );
    expect(hiddenAppealDialog).not.toHaveTextContent("public akışa döner");
  });

  it("hides accept actions and links while keeping reject actions when a diverged destination topic is MERGED", async () => {
    const mergedOriginTopic = {
      id: "12121212-1212-4121-8121-121212121212",
      publicId: 12,
      title: "Önceki Taşınma Başlığı",
      slug: "onceki-tasinma-basligi",
      status: "MERGED",
    };
    listRevivalQueue.mockResolvedValue({
      totalItems: 1,
      items: [
        {
          id: "44444444-4444-4444-8444-444444444499",
          createdAt: new Date("2026-12-29T08:00:00.000Z"),
          submittedBody: "Birleşmiş başlık canlandırma metni.",
          requestedBy: { username: "yazar_merged_1" },
          trashCase: {
            source: "AUTHOR_DELETE",
            sourceReason: "Yazar tarafından silindi.",
            openedAt: new Date("2026-12-28T08:00:00.000Z"),
            topicId: mergedOriginTopic.id,
            topic: mergedOriginTopic,
          },
          entry: {
            id: "55555555-5555-4555-8555-555555555599",
            publicId: 505,
            topicId: TOPIC_A.id,
            body: "Birleşmiş başlık canlandırma metni.",
            status: "DELETED",
            topic: TOPIC_A,
          },
          previousRevision: {
            id: "66666666-6666-4666-8666-666666666699",
            body: "Önceki entry metni.",
            createdAt: new Date("2026-12-28T08:00:00.000Z"),
          },
        },
      ],
    });
    listAppealQueue.mockResolvedValue({
      totalItems: 1,
      items: [
        {
          id: "77777777-7777-4777-8777-777777777799",
          createdAt: new Date("2026-12-29T09:00:00.000Z"),
          moderationReason: "Yazar tarafından silindi.",
          topicTitleSnapshot: "Önceki Taşınma Başlığı Snapshot",
          bodySnapshot: "Birleşmiş başlık itiraz metni.",
          correction: "Düzeltme özeti.",
          defense: "Somut savunma özeti.",
          appellant: { username: "yazar_merged_2" },
          topic: mergedOriginTopic,
          entry: {
            id: "88888888-8888-4888-8888-888888888899",
            publicId: 506,
            topicId: TOPIC_A.id,
            status: "DELETED",
            topic: TOPIC_A,
          },
          trashCase: {
            source: "AUTHOR_DELETE",
            sourceReason: "Yazar tarafından silindi.",
            openedAt: new Date("2026-12-28T09:00:00.000Z"),
            topicId: mergedOriginTopic.id,
            topic: mergedOriginTopic,
          },
        },
      ],
    });

    const page = await EntryReviewPage({ searchParams: Promise.resolve({}) });
    render(page);

    const revivalArticle = screen.getByRole("link", { name: "#505" }).closest("article")!;
    expect(within(revivalArticle).queryByRole("button", { name: "Canlandır" })).toBeNull();
    expect(within(revivalArticle).getByRole("button", { name: "Reddet" })).toBeVisible();
    expect(
      Array.from(revivalArticle.querySelectorAll("a")).map((link) => link.getAttribute("href")),
    ).toEqual(["/entry/505"]);
    expect(
      within(revivalArticle).getByText(
        "Entry’nin güncel başlığı ilk vaka başlığından farklıdır; çöp ve itiraz kayıtları değiştirilmez ve ilk başlık kaydını korur.",
      ),
    ).toBeVisible();
    expect(revivalArticle).not.toHaveTextContent("güncel dönüş başlığında yayımlar");
    expect(revivalArticle).not.toHaveTextContent("public akışa döner");
    expect(
      within(revivalArticle).getByText(
        "Dönüş başlığı birleşmiş durumda; kabul kararı uygulanamaz, yalnızca ret kararı verilebilir.",
      ),
    ).toBeVisible();

    const appealArticle = screen.getByRole("link", { name: "#506" }).closest("article")!;
    expect(within(appealArticle).queryByRole("button", { name: "İtirazı kabul et" })).toBeNull();
    expect(within(appealArticle).getByRole("button", { name: "İtirazı reddet" })).toBeVisible();
    expect(
      Array.from(appealArticle.querySelectorAll("a")).map((link) => link.getAttribute("href")),
    ).toEqual(["/entry/506"]);
    expect(
      within(appealArticle).getByText(
        "Entry’nin güncel başlığı ilk vaka başlığından farklıdır; çöp ve itiraz kayıtları değiştirilmez ve ilk başlık kaydını korur.",
      ),
    ).toBeVisible();
    expect(appealArticle).not.toHaveTextContent("güncel dönüş başlığında yayımlar");
    expect(appealArticle).not.toHaveTextContent("public akışa döner");
    expect(
      within(appealArticle).getByText(
        "Dönüş başlığı birleşmiş durumda; kabul kararı uygulanamaz, yalnızca ret kararı verilebilir.",
      ),
    ).toBeVisible();
  });

  it("shows historical snapshot title separately when the same topic was renamed after appeal", async () => {
    listRevivalQueue.mockResolvedValue({ totalItems: 0, items: [] });
    listAppealQueue.mockResolvedValue({
      totalItems: 1,
      items: [
        {
          id: "99999999-9999-4999-8999-999999999999",
          createdAt: new Date("2026-12-29T09:00:00.000Z"),
          moderationReason: "Gerekçe metni.",
          topicTitleSnapshot: "Eski Başlık Adı",
          bodySnapshot: "İtiraza konu exact metin.",
          correction: "Düzeltme özeti.",
          defense: "Somut savunma özeti.",
          appellant: { username: "yazar_uc" },
          topic: { ...TOPIC_B, title: "Yeni Başlık Adı" },
          entry: {
            id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            publicId: 503,
            topicId: TOPIC_B.id,
            status: "HIDDEN",
            topic: { ...TOPIC_B, title: "Yeni Başlık Adı" },
          },
          trashCase: {
            source: "MODERATION_HIDE",
            sourceReason: "Gerekçe metni.",
            openedAt: new Date("2026-12-28T09:00:00.000Z"),
            topicId: TOPIC_B.id,
            topic: { ...TOPIC_B, title: "Yeni Başlık Adı" },
          },
        },
      ],
    });

    const page = await EntryReviewPage({ searchParams: Promise.resolve({}) });
    render(page);

    const appealArticle = screen.getByRole("link", { name: "#503" }).closest("article")!;
    expect(
      within(appealArticle).getByText("İtiraz anındaki başlık kaydı (tarihsel):"),
    ).toBeVisible();
    expect(within(appealArticle).getByText("Eski Başlık Adı")).toBeVisible();
    expect(within(appealArticle).queryByText("İlk vaka başlığı (tarihsel kayıt):")).toBeNull();
  });
});
