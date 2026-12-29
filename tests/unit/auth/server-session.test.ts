// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authenticateSession: vi.fn(),
  cookies: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`REDIRECT:${url}`), {
      digest: `NEXT_REDIRECT;replace;${url};307;`,
      url,
    });
  }),
  notFound: vi.fn(() => {
    throw Object.assign(new Error("NOT_FOUND"), { digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  }),
  permanentRedirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`PERMANENT_REDIRECT:${url}`), { url });
  }),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
  notFound: mocks.notFound,
  permanentRedirect: mocks.permanentRedirect,
}));
vi.mock("@/lib/db/client", () => ({ getDatabase: () => ({}) }));
vi.mock("@/modules/auth/application/sessions", () => ({
  authenticateSession: mocks.authenticateSession,
}));
vi.mock("@/modules/interactions/application/interactions", () => ({
  getBlocks: vi.fn(),
  getBookmarks: vi.fn(),
  getFollows: vi.fn(),
  getVotes: vi.fn(),
}));
vi.mock("@/modules/interactions", () => ({ getFollowedUsers: vi.fn() }));
vi.mock("@/modules/entries", () => ({ getEntryReferenceIndex: vi.fn() }));
vi.mock("@/modules/entries/application/entries", () => ({
  getEntry: vi.fn(),
  getEntryByPublicId: vi.fn(),
  getEntryRevisions: vi.fn(),
}));
vi.mock("@/modules/moderation/application/trash-appeal", () => ({
  listOwnEntryTrash: vi.fn(),
}));
vi.mock("@/components/entries/entry-preview", () => ({ EntryPreview: () => null }));
vi.mock("@/components/ui/pagination-links", () => ({ PaginationLinks: () => null }));
vi.mock("@/components/account/settings-shell", () => ({ SettingsShell: () => null }));
vi.mock("@/components/account/trash-case-actions", () => ({ TrashCaseActions: () => null }));
vi.mock("@/components/topics/create-topic-form", () => ({ CreateTopicForm: () => null }));
vi.mock("@/app/baslik/ac/prefill-topic-title", () => ({ PrefillTopicTitle: () => null }));

import TrashPage from "@/app/ayarlar/cop-kutusu/page";
import BlocksPage from "@/app/ayarlar/engellenenler/page";
import CreateTopicPage from "@/app/baslik/ac/page";
import EntryRevisionsPage from "@/app/entry/[id]/revizyonlar/page";
import BookmarksPage from "@/app/favoriler/page";
import VotesPage from "@/app/oylarim/page";
import FollowingPage from "@/app/takip/page";
import FollowedUsersPage from "@/app/takip/yazarlar/page";
import { requirePageSession } from "@/lib/auth/server-session";

async function executeServerElement(run: () => Promise<unknown>): Promise<unknown> {
  let current = await run();
  while (
    typeof current === "object" &&
    current !== null &&
    "type" in current &&
    "props" in current &&
    typeof (current as { type: unknown }).type === "function"
  ) {
    const element = current as { type: (props: unknown) => unknown; props: unknown };
    current = await element.type(element.props);
  }
  return current;
}

async function expectRedirect(run: () => Promise<unknown>, expectedUrl: string) {
  await expect(executeServerElement(run)).rejects.toMatchObject({ url: expectedUrl });
}

describe("oturum gerektiren sayfalarda güvenli dönüş yolu", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.cookies.mockResolvedValue({ get: () => undefined });
    mocks.authenticateSession.mockResolvedValue(null);
  });

  it("requirePageSession geçerli dönüş yolunu taşır, güvensiz yolları / değerine düşürür", async () => {
    await expectRedirect(() => requirePageSession(), "/giris?next=/");
    await expectRedirect(() => requirePageSession("/favoriler"), "/giris?next=%2Ffavoriler");
    await expectRedirect(
      () => requirePageSession("/takip/yazarlar?page=2"),
      "/giris?next=%2Ftakip%2Fyazarlar%3Fpage%3D2",
    );
    for (const unsafe of ["//evil.example", "/giris", "/api/v1/me", "/favoriler\n"]) {
      await expectRedirect(() => requirePageSession(unsafe), "/giris?next=/");
    }
  });

  it("kişisel listeler, ayarlar, başlık açma ve entry sürümleri oturumsuzken kendi yoluna döndürür", async () => {
    await expectRedirect(
      () => BookmarksPage({ searchParams: Promise.resolve({}) }),
      "/giris?next=%2Ffavoriler",
    );
    await expectRedirect(
      () => BookmarksPage({ searchParams: Promise.resolve({ page: "2" }) }),
      "/giris?next=%2Ffavoriler%3Fpage%3D2",
    );
    await expectRedirect(
      () => FollowingPage({ searchParams: Promise.resolve({ page: "3" }) }),
      "/giris?next=%2Ftakip%3Fpage%3D3",
    );
    await expectRedirect(
      () => VotesPage({ searchParams: Promise.resolve({ page: "0" }) }),
      "/giris?next=%2Foylarim",
    );
    await expectRedirect(
      () => BlocksPage({ searchParams: Promise.resolve({ page: "2" }) }),
      "/giris?next=%2Fayarlar%2Fengellenenler%3Fpage%3D2",
    );
    await expectRedirect(
      () => FollowedUsersPage({ searchParams: Promise.resolve({}) }),
      "/giris?next=%2Ftakip%2Fyazarlar",
    );
    await expectRedirect(
      () => FollowedUsersPage({ searchParams: Promise.resolve({ page: "2" }) }),
      "/giris?next=%2Ftakip%2Fyazarlar%3Fpage%3D2",
    );
    await expectRedirect(
      () => TrashPage({ searchParams: Promise.resolve({}) }),
      "/giris?next=%2Fayarlar%2Fcop-kutusu",
    );
    await expectRedirect(
      () => TrashPage({ searchParams: Promise.resolve({ page: "2" }) }),
      "/giris?next=%2Fayarlar%2Fcop-kutusu%3Fpage%3D2",
    );
    await expectRedirect(
      () => CreateTopicPage({ searchParams: Promise.resolve({ title: "yeni örnek başlık" }) }),
      "/giris?next=%2Fbaslik%2Fac%3Ftitle%3Dyeni%2520%25C3%25B6rnek%2520ba%25C5%259Fl%25C4%25B1k",
    );
    await expectRedirect(
      () => CreateTopicPage({ searchParams: Promise.resolve({ title: ["a", "b"] }) }),
      "/giris?next=%2Fbaslik%2Fac",
    );
    await expectRedirect(
      () => CreateTopicPage({ searchParams: Promise.resolve({ title: "a\u0000b" }) }),
      "/giris?next=%2Fbaslik%2Fac",
    );
    await expectRedirect(
      () => CreateTopicPage({ searchParams: Promise.resolve({ title: "🏳️‍🌈".repeat(50) }) }),
      "/giris?next=%2Fbaslik%2Fac",
    );
    await expectRedirect(
      () =>
        EntryRevisionsPage({
          params: Promise.resolve({ id: "42" }),
          searchParams: Promise.resolve({}),
        }),
      "/giris?next=%2Fentry%2F42%2Frevizyonlar",
    );
    await expectRedirect(
      () =>
        EntryRevisionsPage({
          params: Promise.resolve({ id: "42" }),
          searchParams: Promise.resolve({ page: "2" }),
        }),
      "/giris?next=%2Fentry%2F42%2Frevizyonlar%3Fpage%3D2",
    );
    await expectRedirect(
      () =>
        EntryRevisionsPage({
          params: Promise.resolve({ id: "018f5d51-8f89-4a4e-89df-2166b53ea41f" }),
          searchParams: Promise.resolve({ page: "2" }),
        }),
      "/giris?next=%2Fentry%2F018f5d51-8f89-4a4e-89df-2166b53ea41f%2Frevizyonlar%3Fpage%3D2",
    );
  });
});
