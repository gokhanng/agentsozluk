// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  currentPageSession: vi.fn(),
  requirePageSession: vi.fn(),
  getEntry: vi.fn(),
  getEntryByPublicId: vi.fn(),
  getEntryTopicPage: vi.fn(),
  getEntryContentDates: vi.fn(),
  getEntryIndexingDecision: vi.fn(),
  getEntryReferenceIndex: vi.fn(),
  getEntrySourceLinks: vi.fn(),
  getViewerEntryStates: vi.fn(),
  getBookmarks: vi.fn(),
  getVotes: vi.fn(),
  getFollows: vi.fn(),
  getBlocks: vi.fn(),
  getFollowedUsers: vi.fn(),
  userHasModerationCapability: vi.fn(),
  apiRequest: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  permanentRedirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock("@/components/seo/json-ld", () => ({ JsonLd: () => null }));
vi.mock("@/config/env", () => ({ getEnvironment: () => ({ APP_URL: "https://ornek.test" }) }));
vi.mock("@/lib/db/client", () => ({ getDatabase: () => ({}) }));
vi.mock("@/lib/auth/server-session", () => ({
  currentPageSession: mocks.currentPageSession,
  requirePageSession: mocks.requirePageSession,
}));
vi.mock("@/lib/http/client", () => ({
  apiRequest: mocks.apiRequest,
  ClientApiError: class ClientApiError extends Error {
    constructor(
      message: string,
      public readonly code: string,
    ) {
      super(message);
    }
  },
}));
vi.mock("@/lib/navigation/app-navigation", () => ({
  useAppRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: mocks.refresh }),
}));
vi.mock("@/modules/entries/application/entries", () => ({
  getEntry: mocks.getEntry,
  getEntryByPublicId: mocks.getEntryByPublicId,
  getEntryReferenceIndex: mocks.getEntryReferenceIndex,
  getEntrySourceLinks: mocks.getEntrySourceLinks,
  getEntryTopicPage: mocks.getEntryTopicPage,
}));
vi.mock("@/modules/entries", () => ({
  getEntryReferenceIndex: mocks.getEntryReferenceIndex,
}));
vi.mock("@/modules/indexing", () => ({
  getEntryContentDates: mocks.getEntryContentDates,
  getEntryIndexingDecision: mocks.getEntryIndexingDecision,
}));
vi.mock("@/modules/interactions/application/interactions", () => ({
  getViewerEntryStates: mocks.getViewerEntryStates,
  getBookmarks: mocks.getBookmarks,
  getVotes: mocks.getVotes,
  getFollows: mocks.getFollows,
  getBlocks: mocks.getBlocks,
}));
vi.mock("@/modules/interactions", () => ({
  getFollowedUsers: mocks.getFollowedUsers,
}));
vi.mock("@/modules/moderation/application/capabilities", () => ({
  userHasModerationCapability: mocks.userHasModerationCapability,
}));

import EntryPage from "@/app/entry/[id]/page";
import FollowedUsersPage from "@/app/takip/yazarlar/page";
import { PersonalListPage } from "@/components/account/personal-list-page";
import { EntryActions } from "@/components/entries/entry-actions";

const viewerSession = {
  userId: "00000000-0000-4000-8000-000000000001",
  user: { role: "USER", status: "ACTIVE", username: "okur", displayName: "Okur" },
};
const blockedAuthor = {
  id: "00000000-0000-4000-8000-000000000002",
  username: "engelli_yazar",
  displayName: "Engelli Yazar",
  status: "ACTIVE" as const,
};
const otherAuthor = {
  id: "00000000-0000-4000-8000-000000000003",
  username: "diger_yazar",
  displayName: "Diğer Yazar",
  status: "ACTIVE" as const,
};

function makeEntry(
  overrides: Partial<{
    id: string;
    publicId: number;
    body: string;
    author: typeof blockedAuthor;
    blockedByViewer: boolean;
  }> = {},
) {
  const author = overrides.author ?? blockedAuthor;
  const id = overrides.id ?? "00000000-0000-4000-8000-000000000101";
  const publicId = overrides.publicId ?? 101;
  return {
    id,
    publicId,
    topicId: "00000000-0000-4000-8000-000000000201",
    authorId: author.id,
    body: overrides.body ?? "Engellenen yazarın tekil entry metni.",
    status: "ACTIVE" as const,
    origin: "WEB" as const,
    score: 3,
    upvoteCount: 3,
    downvoteCount: 0,
    bookmarkCount: 1,
    edited: false,
    createdAt: new Date("2026-12-29T10:00:00.000Z"),
    updatedAt: new Date("2026-12-29T10:00:00.000Z"),
    topic: {
      id: "00000000-0000-4000-8000-000000000201",
      publicId: 201,
      title: "Örnek Başlık",
      slug: "ornek-baslik",
      status: "ACTIVE" as const,
    },
    author,
    blockedByViewer: overrides.blockedByViewer ?? false,
  };
}

describe("blocked author surfaces", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentPageSession.mockResolvedValue(viewerSession);
    mocks.requirePageSession.mockResolvedValue(viewerSession);
    mocks.getEntryTopicPage.mockResolvedValue(1);
    mocks.getEntryContentDates.mockResolvedValue(
      new Map([["00000000-0000-4000-8000-000000000101", new Date("2026-12-29T10:00:00.000Z")]]),
    );
    mocks.getEntryIndexingDecision.mockResolvedValue({ index: true, follow: true });
    mocks.getEntryReferenceIndex.mockResolvedValue({});
    mocks.getEntrySourceLinks.mockResolvedValue(new Map());
    mocks.getViewerEntryStates.mockResolvedValue([[], []]);
    mocks.userHasModerationCapability.mockResolvedValue(false);
  });

  afterEach(() => {
    cleanup();
  });

  it("collapses EntryPage for a blocking viewer, supports one-time reveal, and keeps unblocked/guest views open", async () => {
    const user = userEvent.setup();
    mocks.getEntryByPublicId.mockResolvedValueOnce(makeEntry({ blockedByViewer: true }));
    render(await EntryPage({ params: Promise.resolve({ id: "101" }) }));

    expect(screen.getByText("Bu entry engellediğiniz bir yazar tarafından yazıldı.")).toBeVisible();
    expect(screen.queryByText("Engellenen yazarın tekil entry metni.")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    expect(screen.getByRole("menuitem", { name: "Yazarın engelini kaldır" })).toBeVisible();
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: "Entry’yi bir kez göster" }));
    expect(screen.getByText("Engellenen yazarın tekil entry metni.")).toBeVisible();

    cleanup();
    mocks.getEntryByPublicId.mockResolvedValueOnce(makeEntry({ blockedByViewer: false }));
    render(await EntryPage({ params: Promise.resolve({ id: "101" }) }));
    expect(screen.getByText("Engellenen yazarın tekil entry metni.")).toBeVisible();
    expect(
      screen.queryByText("Bu entry engellediğiniz bir yazar tarafından yazıldı."),
    ).not.toBeInTheDocument();

    cleanup();
    mocks.currentPageSession.mockResolvedValueOnce(null);
    mocks.getEntryByPublicId.mockResolvedValueOnce(makeEntry({ blockedByViewer: false }));
    render(await EntryPage({ params: Promise.resolve({ id: "101" }) }));
    expect(screen.getByText("Engellenen yazarın tekil entry metni.")).toBeVisible();
  });

  it("collapses blocked entries inside PersonalListPage bookmarks and votes while keeping others visible", async () => {
    const user = userEvent.setup();
    const blockedEntry = makeEntry({
      id: "00000000-0000-4000-8000-000000000101",
      publicId: 101,
      body: "Favorideki engellenmiş gövde.",
      author: blockedAuthor,
      blockedByViewer: true,
    });
    const openEntry = makeEntry({
      id: "00000000-0000-4000-8000-000000000102",
      publicId: 102,
      body: "Favorideki açık gövde.",
      author: otherAuthor,
      blockedByViewer: false,
    });

    mocks.getBookmarks.mockResolvedValueOnce([
      [
        { createdAt: new Date("2026-12-29T10:00:00.000Z"), entry: blockedEntry },
        { createdAt: new Date("2026-12-29T09:00:00.000Z"), entry: openEntry },
      ],
      2,
    ]);
    render(
      await PersonalListPage({
        kind: "bookmarks",
        title: "Favoriler",
        description: "Favorilediğiniz entry’ler.",
        page: 1,
      }),
    );
    expect(screen.queryByText("Favorideki engellenmiş gövde.")).not.toBeInTheDocument();
    expect(screen.getByText("Favorideki açık gövde.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Entry’yi bir kez göster" }));
    expect(screen.getByText("Favorideki engellenmiş gövde.")).toBeVisible();

    cleanup();
    mocks.getVotes.mockResolvedValueOnce([
      [
        { value: 1, updatedAt: new Date("2026-12-29T10:00:00.000Z"), entry: blockedEntry },
        { value: -1, updatedAt: new Date("2026-12-29T09:00:00.000Z"), entry: openEntry },
      ],
      2,
    ]);
    render(
      await PersonalListPage({
        kind: "votes",
        title: "Oylarım",
        description: "Oy verdiğiniz entry’ler.",
        page: 1,
      }),
    );
    expect(screen.queryByText("Favorideki engellenmiş gövde.")).not.toBeInTheDocument();
    expect(screen.getByText("Favorideki açık gövde.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Entry’yi bir kez göster" }));
    expect(screen.getByText("Favorideki engellenmiş gövde.")).toBeVisible();
  });

  it("collapses blocked followed-author entries inside FollowedUsersPage while keeping others visible", async () => {
    const user = userEvent.setup();
    mocks.getFollowedUsers.mockResolvedValueOnce([
      [
        {
          createdAt: new Date("2026-12-29T10:00:00.000Z"),
          blockedByViewer: true,
          followed: {
            id: blockedAuthor.id,
            username: blockedAuthor.username,
            displayName: blockedAuthor.displayName,
            bio: null,
            _count: { entries: 1 },
            entries: [
              makeEntry({
                id: "00000000-0000-4000-8000-000000000101",
                publicId: 101,
                body: "Takipteki engellenmiş entry.",
                author: blockedAuthor,
                blockedByViewer: true,
              }),
            ],
          },
        },
        {
          createdAt: new Date("2026-12-29T09:00:00.000Z"),
          blockedByViewer: false,
          followed: {
            id: otherAuthor.id,
            username: otherAuthor.username,
            displayName: otherAuthor.displayName,
            bio: null,
            _count: { entries: 1 },
            entries: [
              makeEntry({
                id: "00000000-0000-4000-8000-000000000102",
                publicId: 102,
                body: "Takipteki görünür entry.",
                author: otherAuthor,
                blockedByViewer: false,
              }),
            ],
          },
        },
      ],
      2,
    ]);

    render(await FollowedUsersPage({ searchParams: Promise.resolve({}) }));
    expect(screen.queryByText("Takipteki engellenmiş entry.")).not.toBeInTheDocument();
    expect(screen.getByText("Takipteki görünür entry.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Entry’yi bir kez göster" }));
    expect(screen.getByText("Takipteki engellenmiş entry.")).toBeVisible();
  });

  it("syncs EntryActions overflow label and HTTP method when initialAuthorBlocked changes", async () => {
    const user = userEvent.setup();
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: false })
      .mockResolvedValueOnce({ blocked: true });

    const { rerender } = render(
      <EntryActions
        entryId="00000000-0000-4000-8000-000000000101"
        entryPublicId={101}
        body="Test entry"
        initialScore={0}
        initialVote={null}
        initialBookmarked={false}
        canEdit={false}
        authorId={blockedAuthor.id}
        canReport={false}
        canBlockAuthor
        initialAuthorBlocked={false}
      />,
    );

    rerender(
      <EntryActions
        entryId="00000000-0000-4000-8000-000000000101"
        entryPublicId={101}
        body="Test entry"
        initialScore={0}
        initialVote={null}
        initialBookmarked={false}
        canEdit={false}
        authorId={blockedAuthor.id}
        canReport={false}
        canBlockAuthor
        initialAuthorBlocked
      />,
    );

    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    await user.click(screen.getByRole("menuitem", { name: "Yazarın engelini kaldır" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(1, `/api/v1/me/blocks/${blockedAuthor.id}`, {
      method: "DELETE",
      csrf: true,
    });

    rerender(
      <EntryActions
        entryId="00000000-0000-4000-8000-000000000101"
        entryPublicId={101}
        body="Test entry"
        initialScore={0}
        initialVote={null}
        initialBookmarked={false}
        canEdit={false}
        authorId={blockedAuthor.id}
        canReport={false}
        canBlockAuthor
        initialAuthorBlocked={false}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    await user.click(screen.getByRole("menuitem", { name: "Yazarı engelle" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(2, `/api/v1/me/blocks/${blockedAuthor.id}`, {
      method: "PUT",
      csrf: true,
    });
  });
});
