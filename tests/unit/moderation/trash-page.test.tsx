// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { cookies, authenticateSession, listOwnEntryTrash } = vi.hoisted(() => ({
  cookies: vi.fn(async () => ({
    get: () => ({ value: "test-session-token" }),
  })),
  authenticateSession: vi.fn(),
  listOwnEntryTrash: vi.fn(),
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
  usePathname: () => "/ayarlar/cop-kutusu",
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/db/client", () => ({ getDatabase: () => ({}) }));
vi.mock("@/modules/auth/application/sessions", () => ({ authenticateSession }));
vi.mock("@/modules/moderation/application/trash-appeal", () => ({ listOwnEntryTrash }));

const { default: TrashPage } = await import("@/app/ayarlar/cop-kutusu/page");

const USER_ID = "22222222-2222-4222-8222-222222222222";
const TOPIC_A = {
  id: "11111111-1111-4111-8111-111111111111",
  publicId: 11,
  title: "Taşınma Öncesi Başlık",
  slug: "tasinma-oncesi-baslik",
  status: "MERGED",
};
const TOPIC_B = {
  id: "33333333-3333-4333-8333-333333333333",
  publicId: 22,
  title: "Güncel Hedef Başlık",
  slug: "guncel-hedef-baslik",
  status: "ACTIVE",
};

beforeEach(() => {
  authenticateSession.mockResolvedValue({
    userId: USER_ID,
    user: {
      id: USER_ID,
      kind: "HUMAN",
      role: "USER",
      status: "ACTIVE",
    },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("TrashPage historical vs current topic display", () => {
  it("keeps active destination links and renders hidden or merged destinations as plain text with entry links preserved", async () => {
    listOwnEntryTrash.mockResolvedValue({
      totalItems: 4,
      items: [
        {
          id: "case-1",
          entryId: "00000000-0000-4000-8000-000000000601",
          authorId: USER_ID,
          topicId: TOPIC_B.id,
          source: "AUTHOR_DELETE",
          sourceReason: "Yazar tarafından silindi.",
          openedAt: new Date("2026-12-28T08:00:00.000Z"),
          closedAt: null,
          entry: {
            id: "00000000-0000-4000-8000-000000000601",
            publicId: 601,
            topicId: TOPIC_B.id,
            body: "Aynı başlıktaki silinen entry.",
            status: "DELETED",
            updatedAt: new Date("2026-12-28T08:00:00.000Z"),
            author: { id: USER_ID, username: "yazar", displayName: "Yazar" },
            topic: TOPIC_B,
          },
          topic: TOPIC_B,
          revivalRequests: [],
          appeals: [],
        },
        {
          id: "case-2",
          entryId: "00000000-0000-4000-8000-000000000602",
          authorId: USER_ID,
          topicId: TOPIC_A.id,
          source: "MODERATION_HIDE",
          sourceReason: "Biçim gerekçesi.",
          openedAt: new Date("2026-12-28T09:00:00.000Z"),
          closedAt: null,
          entry: {
            id: "00000000-0000-4000-8000-000000000602",
            publicId: 602,
            topicId: TOPIC_B.id,
            body: "Birleşme sonrası açık vaka entry.",
            status: "HIDDEN",
            updatedAt: new Date("2026-12-28T09:00:00.000Z"),
            author: { id: USER_ID, username: "yazar", displayName: "Yazar" },
            topic: { ...TOPIC_B, status: "HIDDEN" },
          },
          topic: TOPIC_A,
          revivalRequests: [],
          appeals: [],
        },
        {
          id: "case-3",
          entryId: "00000000-0000-4000-8000-000000000603",
          authorId: USER_ID,
          topicId: TOPIC_A.id,
          source: "AUTHOR_DELETE",
          sourceReason: "Yazar tarafından silindi.",
          openedAt: new Date("2026-12-27T09:00:00.000Z"),
          closedAt: new Date("2026-12-28T10:00:00.000Z"),
          entry: {
            id: "00000000-0000-4000-8000-000000000603",
            publicId: 603,
            topicId: TOPIC_B.id,
            body: "Kapanmış ayrışık vaka entry.",
            status: "ACTIVE",
            updatedAt: new Date("2026-12-28T10:00:00.000Z"),
            author: { id: USER_ID, username: "yazar", displayName: "Yazar" },
            topic: { ...TOPIC_B, status: "HIDDEN" },
          },
          topic: TOPIC_A,
          revivalRequests: [],
          appeals: [],
        },
        {
          id: "case-4",
          entryId: "00000000-0000-4000-8000-000000000604",
          authorId: USER_ID,
          topicId: TOPIC_A.id,
          source: "AUTHOR_DELETE",
          sourceReason: "Yazar tarafından silindi.",
          openedAt: new Date("2026-12-27T08:00:00.000Z"),
          closedAt: null,
          entry: {
            id: "00000000-0000-4000-8000-000000000604",
            publicId: 604,
            topicId: TOPIC_A.id,
            body: "Birleşmiş başlık altında açık vaka entry.",
            status: "DELETED",
            updatedAt: new Date("2026-12-27T08:00:00.000Z"),
            author: { id: USER_ID, username: "yazar", displayName: "Yazar" },
            topic: TOPIC_A,
          },
          topic: TOPIC_A,
          revivalRequests: [],
          appeals: [],
        },
      ],
    });

    const page = await TrashPage({ searchParams: Promise.resolve({}) });
    render(page);

    const sameCard = screen.getByRole("link", { name: "#601" }).closest("article")!;
    expect(within(sameCard).queryByText("İlk vaka başlığı (tarihsel kayıt):")).toBeNull();
    expect(within(sameCard).getByRole("link", { name: "Güncel Hedef Başlık" })).toHaveAttribute(
      "href",
      "/baslik/guncel-hedef-baslik--22",
    );

    const openDivergedCard = screen.getByRole("link", { name: "#602" }).closest("article")!;
    expect(within(openDivergedCard).getByText("Taşınma Öncesi Başlık (birleşmiş)")).toBeVisible();
    expect(
      within(openDivergedCard).getByText(
        "Dönüş başlığı şu an gizli; kabul edilirse entry bu gizli başlık altında etkinleşir, ancak başlık yeniden açılana kadar herkese açık akışta görünmez.",
      ),
    ).toBeVisible();
    expect(
      within(openDivergedCard).queryByRole("link", { name: /Güncel Hedef Başlık/ }),
    ).toBeNull();
    expect(within(openDivergedCard).getAllByText("Güncel Hedef Başlık (gizli)")).toHaveLength(2);
    expect(
      Array.from(openDivergedCard.querySelectorAll("a")).map((link) => link.getAttribute("href")),
    ).toEqual(["/entry/602"]);

    const closedDivergedCard = screen.getByRole("link", { name: "#603" }).closest("article")!;
    expect(within(closedDivergedCard).getByText("KAPANDI")).toBeVisible();
    expect(within(closedDivergedCard).getByText("Taşınma Öncesi Başlık (birleşmiş)")).toBeVisible();
    expect(
      within(closedDivergedCard).queryByRole("link", { name: /Güncel Hedef Başlık/ }),
    ).toBeNull();
    expect(within(closedDivergedCard).getAllByText("Güncel Hedef Başlık (gizli)")).toHaveLength(2);
    expect(
      Array.from(closedDivergedCard.querySelectorAll("a")).map((link) => link.getAttribute("href")),
    ).toEqual(["/entry/603"]);
    expect(
      within(closedDivergedCard).queryByText(
        "Dönüş başlığı şu an gizli; kabul edilirse entry bu gizli başlık altında etkinleşir, ancak başlık yeniden açılana kadar herkese açık akışta görünmez.",
      ),
    ).toBeNull();

    const mergedCard = screen.getByRole("link", { name: "#604" }).closest("article")!;
    expect(within(mergedCard).queryByRole("link", { name: /Taşınma Öncesi Başlık/ })).toBeNull();
    expect(within(mergedCard).getByText("Taşınma Öncesi Başlık (birleşmiş)")).toBeVisible();
    expect(
      Array.from(mergedCard.querySelectorAll("a")).map((link) => link.getAttribute("href")),
    ).toEqual(["/entry/604"]);
  });
});
