// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  apiRequest: vi.fn(),
  refresh: vi.fn(),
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

import { EntryActions } from "@/components/entries/entry-actions";
import { EntryPreview } from "@/components/entries/entry-preview";
import { ProfileActions } from "@/components/users/profile-actions";
import {
  isSnapshotStrictlyNewer,
  isXidVisibleInSnapshot,
  parsePgSnapshot,
  parsePgXid,
  toggleAuthorBlockShared,
  useAuthorBlockState,
} from "@/lib/client/author-block-sync";
import { ClientApiError } from "@/lib/http/client";

const USER_ID = "00000000-0000-4000-8000-000000000010";
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000020";

describe("ProfileActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.apiRequest.mockReset();
  });

  afterEach(async () => {
    cleanup();
    await Promise.resolve();
  });

  it("refreshes the profile after blocking and unblocking", async () => {
    const user = userEvent.setup();
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true })
      .mockResolvedValueOnce({ blocked: false });

    render(
      <ProfileActions
        userId={USER_ID}
        username="ornek_yazar"
        initialBlocked={false}
        initialFollowed={false}
        canModerate={false}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(1, `/api/v1/me/blocks/${USER_ID}`, {
      method: "PUT",
      csrf: true,
    });
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Kullanıcı engellendi.");
    expect(mocks.refresh).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(2, `/api/v1/me/blocks/${USER_ID}`, {
      method: "DELETE",
      csrf: true,
    });
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Engel kaldırıldı.");
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
  });

  it("syncs blocked state when initialBlocked prop changes externally", () => {
    const { rerender } = render(
      <ProfileActions
        userId={USER_ID}
        username="ornek_yazar"
        initialBlocked={false}
        initialFollowed={false}
        canModerate={false}
      />,
    );
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();

    rerender(
      <ProfileActions
        userId={USER_ID}
        username="ornek_yazar"
        initialBlocked={true}
        initialFollowed={true}
        canModerate={false}
      />,
    );
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Takibi bırak" })).toBeVisible();
    expect(mocks.apiRequest).not.toHaveBeenCalled();
  });

  it("does not refresh when toggling block fails", async () => {
    const user = userEvent.setup();
    mocks.apiRequest.mockRejectedValueOnce(
      new ClientApiError("Engelleme başarısız.", "INTERNAL_ERROR"),
    );

    render(
      <ProfileActions
        userId={USER_ID}
        username="ornek_yazar"
        initialBlocked={false}
        initialFollowed={false}
        canModerate={false}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Engelleme başarısız.");
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("ignores delayed responses after unmount or userId change", async () => {
    const user = userEvent.setup();
    let resolveFirst!: (value: { blocked: boolean }) => void;
    let resolveSecond!: (value: { blocked: boolean }) => void;
    mocks.apiRequest
      .mockImplementationOnce(
        () =>
          new Promise<{ blocked: boolean }>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<{ blocked: boolean }>((resolve) => {
            resolveSecond = resolve;
          }),
      );

    const view = render(
      <ProfileActions
        userId={USER_ID}
        username="ornek_yazar"
        initialBlocked={false}
        initialFollowed={false}
        canModerate={false}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    view.unmount();
    await act(async () => {
      resolveFirst({ blocked: true });
    });
    expect(mocks.refresh).not.toHaveBeenCalled();

    const rerendered = render(
      <ProfileActions
        userId={USER_ID}
        username="ornek_yazar"
        initialBlocked={false}
        initialFollowed={false}
        canModerate={false}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    rerendered.rerender(
      <ProfileActions
        userId={OTHER_USER_ID}
        username="diger_yazar"
        initialBlocked={false}
        initialFollowed={false}
        canModerate={false}
      />,
    );
    await act(async () => {
      resolveSecond({ blocked: true });
    });
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeEnabled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("coordinates delayed ProfileActions PUT followed by EntryActions DELETE under StrictMode", async () => {
    const user = userEvent.setup();
    let resolvePut!: (value: { blocked: boolean }) => void;
    mocks.apiRequest
      .mockImplementationOnce(
        () =>
          new Promise<{ blocked: boolean }>((resolve) => {
            resolvePut = resolve;
          }),
      )
      .mockResolvedValueOnce({ blocked: false })
      .mockResolvedValueOnce({ blocked: true });

    render(
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={false}
          initialFollowed={false}
          canModerate={false}
        />
        <EntryActions
          entryId="00000000-0000-4000-8000-000000000101"
          entryPublicId={101}
          body="Test entry"
          initialScore={0}
          initialVote={null}
          initialBookmarked={false}
          canEdit={false}
          authorId={USER_ID}
          canReport={false}
          canBlockAuthor
          initialAuthorBlocked={false}
        />
      </StrictMode>,
    );

    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(1, `/api/v1/me/blocks/${USER_ID}`, {
      method: "PUT",
      csrf: true,
    });
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    expect(screen.getByRole("menuitem", { name: "Yazarı engelle" })).toHaveAttribute(
      "data-disabled",
    );
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvePut({ blocked: true });
    });
    expect(screen.getByRole("button", { name: "Engeli kaldır", hidden: true })).toBeEnabled();
    expect(screen.getByRole("menuitem", { name: "Yazarın engelini kaldır" })).not.toHaveAttribute(
      "data-disabled",
    );
    expect(screen.getByText("Kullanıcı engellendi.")).toBeVisible();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("menuitem", { name: "Yazarın engelini kaldır" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(2, `/api/v1/me/blocks/${USER_ID}`, {
      method: "DELETE",
      csrf: true,
    });
    expect(screen.queryByText("Kullanıcı engellendi.")).not.toBeInTheDocument();
    expect(screen.getByText("Yazarın engeli kaldırıldı.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeEnabled();
    expect(mocks.refresh).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(3, `/api/v1/me/blocks/${USER_ID}`, {
      method: "PUT",
      csrf: true,
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(3);
  });

  it("coordinates delayed EntryActions PUT followed by ProfileActions DELETE under StrictMode", async () => {
    const user = userEvent.setup();
    let resolvePut!: (value: { blocked: boolean }) => void;
    mocks.apiRequest
      .mockImplementationOnce(
        () =>
          new Promise<{ blocked: boolean }>((resolve) => {
            resolvePut = resolve;
          }),
      )
      .mockResolvedValueOnce({ blocked: false })
      .mockResolvedValueOnce({ blocked: true });

    render(
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={false}
          initialFollowed={false}
          canModerate={false}
        />
        <EntryActions
          entryId="00000000-0000-4000-8000-000000000101"
          entryPublicId={101}
          body="Test entry"
          initialScore={0}
          initialVote={null}
          initialBookmarked={false}
          canEdit={false}
          authorId={USER_ID}
          canReport={false}
          canBlockAuthor
          initialAuthorBlocked={false}
        />
      </StrictMode>,
    );

    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    await user.click(screen.getByRole("menuitem", { name: "Yazarı engelle" }));
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(1, `/api/v1/me/blocks/${USER_ID}`, {
      method: "PUT",
      csrf: true,
    });
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeDisabled();

    await act(async () => {
      resolvePut({ blocked: true });
    });
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeEnabled();
    expect(screen.getByText("Yazar engellendi.")).toBeVisible();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(2, `/api/v1/me/blocks/${USER_ID}`, {
      method: "DELETE",
      csrf: true,
    });
    expect(screen.queryByText("Yazar engellendi.")).not.toBeInTheDocument();
    expect(screen.getByText("Engel kaldırıldı.")).toBeVisible();
    expect(mocks.refresh).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    await user.click(screen.getByRole("menuitem", { name: "Yazarı engelle" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(3, `/api/v1/me/blocks/${USER_ID}`, {
      method: "PUT",
      csrf: true,
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(3);
  });

  it("ignores concurrent toggleAuthorBlockShared calls for the same author", async () => {
    let resolveFirst!: (value: { blocked: boolean }) => void;
    mocks.apiRequest.mockImplementationOnce(
      () =>
        new Promise<{ blocked: boolean }>((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const first = toggleAuthorBlockShared({
      authorId: USER_ID,
      currentBlocked: false,
      source: Symbol("first"),
    });
    const second = await toggleAuthorBlockShared({
      authorId: USER_ID,
      currentBlocked: false,
      source: Symbol("second"),
    });
    expect(second).toEqual({ status: "ignored" });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);

    resolveFirst({ blocked: true });
    await expect(first).resolves.toEqual({ status: "completed", blocked: true });
  });

  it("keeps blocked state when a new EntryActions card mounts with stale false prop after ProfileActions PUT", async () => {
    const user = userEvent.setup();
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true })
      .mockResolvedValueOnce({ blocked: false });

    const view = render(
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={false}
          initialFollowed={false}
          canModerate={false}
        />
      </StrictMode>,
    );

    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(1, `/api/v1/me/blocks/${USER_ID}`, {
      method: "PUT",
      csrf: true,
    });
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();

    view.rerender(
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={false}
          initialFollowed={false}
          canModerate={false}
        />
        <EntryActions
          entryId="00000000-0000-4000-8000-000000000102"
          entryPublicId={102}
          body="Yeni kart"
          initialScore={0}
          initialVote={null}
          initialBookmarked={false}
          canEdit={false}
          authorId={USER_ID}
          canReport={false}
          canBlockAuthor
          initialAuthorBlocked={false}
        />
      </StrictMode>,
    );

    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(2, `/api/v1/me/blocks/${USER_ID}`, {
      method: "DELETE",
      csrf: true,
    });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(2);
  });

  it("preserves success notice on matching refresh and rejects delayed MVCC true after PUT then DELETE", async () => {
    const user = userEvent.setup();
    mocks.apiRequest.mockResolvedValueOnce({ blocked: true });

    const renderBoth = (initialBlocked: boolean, blockSyncSnapshot?: string) => (
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={initialBlocked}
          {...(blockSyncSnapshot ? { blockSyncSnapshot } : {})}
          initialFollowed={false}
          canModerate={false}
        />
        <EntryActions
          entryId="00000000-0000-4000-8000-000000000103"
          entryPublicId={103}
          body="Senkron test entry"
          initialScore={0}
          initialVote={null}
          initialBookmarked={false}
          canEdit={false}
          authorId={USER_ID}
          canReport={false}
          canBlockAuthor
          initialAuthorBlocked={initialBlocked}
          {...(blockSyncSnapshot ? { blockSyncSnapshot } : {})}
        />
      </StrictMode>
    );

    const matchingView = render(renderBoth(false));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    expect(screen.getByText("Kullanıcı engellendi.")).toBeVisible();
    matchingView.rerender(renderBoth(true));
    expect(screen.getByText("Kullanıcı engellendi.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    matchingView.unmount();
    await Promise.resolve();

    mocks.apiRequest.mockReset();
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true, syncVersion: "101" })
      .mockResolvedValueOnce({ blocked: false, syncVersion: "102" })
      .mockResolvedValueOnce({ blocked: true, syncVersion: "103" });

    const delayedView = render(renderBoth(false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(2, `/api/v1/me/blocks/${USER_ID}`, {
      method: "DELETE",
      csrf: true,
    });
    expect(screen.getByText("Engel kaldırıldı.")).toBeVisible();

    delayedView.rerender(renderBoth(true, "102:102:"));
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(3, `/api/v1/me/blocks/${USER_ID}`, {
      method: "PUT",
      csrf: true,
    });
    delayedView.unmount();
    await Promise.resolve();

    mocks.apiRequest.mockReset();
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true })
      .mockResolvedValueOnce({ blocked: false });

    const externalWithoutSnapshotView = render(renderBoth(false));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    externalWithoutSnapshotView.rerender(renderBoth(true));
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
  });

  it("refreshes once and collapses a newly mounted card body when the initiating card unmounts before PUT resolves", async () => {
    const user = userEvent.setup();
    let resolvePut!: (value: { blocked: boolean }) => void;
    mocks.apiRequest.mockImplementationOnce(
      () =>
        new Promise<{ blocked: boolean }>((resolve) => {
          resolvePut = resolve;
        }),
    );

    const baseActions = {
      vote: null,
      bookmarked: false,
      canEdit: false,
      canReport: false,
      canBlockAuthor: true,
    };
    const cardA = {
      id: "00000000-0000-4000-8000-000000000201",
      publicId: 201,
      body: "Kart A özgün metni.",
      score: 1,
      createdAt: new Date("2026-12-29T10:00:00.000Z"),
      topic: { id: "t1", publicId: 1, title: "Konu", slug: "konu" },
      author: { id: USER_ID, username: "ornek_yazar", displayName: "Örnek Yazar" },
      blockedByViewer: false,
    };
    const cardB = {
      ...cardA,
      id: "00000000-0000-4000-8000-000000000202",
      publicId: 202,
      body: "Kart B özgün metni.",
      blockedByViewer: false,
    };

    const renderScene = (card: typeof cardA) => (
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={false}
          initialFollowed={false}
          canModerate={false}
        />
        <EntryPreview key={card.id} entry={card} actions={baseActions} />
      </StrictMode>
    );

    const view = render(renderScene(cardA));
    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    await user.click(screen.getByRole("menuitem", { name: "Yazarı engelle" }));
    expect(mocks.apiRequest).toHaveBeenCalledTimes(1);

    view.rerender(renderScene(cardB));
    expect(screen.getByText("Kart B özgün metni.")).toBeVisible();

    await act(async () => {
      resolvePut({ blocked: true });
    });

    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.getByText("Bu entry engellediğiniz bir yazar tarafından yazıldı.")).toBeVisible();
    expect(screen.queryByText("Kart B özgün metni.")).not.toBeInTheDocument();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("reapplies deferred server blocked state when an in-flight PUT fails", async () => {
    const user = userEvent.setup();
    let rejectPut!: (error: Error) => void;
    mocks.apiRequest
      .mockImplementationOnce(
        () =>
          new Promise<{ blocked: boolean }>((_, reject) => {
            rejectPut = reject;
          }),
      )
      .mockResolvedValueOnce({ blocked: false });

    const renderProfile = (initialBlocked: boolean) => (
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={initialBlocked}
          initialFollowed={false}
          canModerate={false}
        />
      </StrictMode>
    );

    const view = render(renderProfile(false));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    view.rerender(renderProfile(true));

    await act(async () => {
      rejectPut(new ClientApiError("Engelleme başarısız.", "INTERNAL_ERROR"));
    });

    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Engelleme başarısız.");
    expect(mocks.refresh).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(2, `/api/v1/me/blocks/${USER_ID}`, {
      method: "DELETE",
      csrf: true,
    });
  });

  it("keeps vote error notice visible when block PUT succeeds in EntryActions", async () => {
    const user = userEvent.setup();
    let resolveBlock!: (value: { blocked: boolean }) => void;
    mocks.apiRequest
      .mockImplementationOnce(
        () =>
          new Promise<{ blocked: boolean }>((resolve) => {
            resolveBlock = resolve;
          }),
      )
      .mockRejectedValueOnce(new ClientApiError("Oy kaydedilemedi.", "INTERNAL_ERROR"));

    render(
      <StrictMode>
        <EntryActions
          entryId="00000000-0000-4000-8000-000000000104"
          entryPublicId={104}
          body="Bildirim ayrım entry"
          initialScore={0}
          initialVote={null}
          initialBookmarked={false}
          canEdit={false}
          authorId={USER_ID}
          canReport={false}
          canBlockAuthor
          initialAuthorBlocked={false}
        />
      </StrictMode>,
    );

    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    await user.click(screen.getByRole("menuitem", { name: "Yazarı engelle" }));
    await user.click(screen.getByRole("button", { name: "Artı oy ver" }));

    expect(screen.getByText("Oy kaydedilemedi.")).toBeVisible();

    await act(async () => {
      resolveBlock({ blocked: true });
    });

    expect(screen.getByText("Oy kaydedilemedi.")).toBeVisible();
    expect(screen.getByText("Yazar engellendi.")).toBeVisible();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("evaluates PostgreSQL MVCC snapshot and xid ordering helpers accurately", () => {
    expect(parsePgXid("101")).toBe(101n);
    expect(parsePgXid("0")).toBeNull();
    expect(parsePgXid("abc")).toBeNull();
    expect(parsePgXid("01")).toBeNull();

    const snapWithXip = parsePgSnapshot("100:105:100,103");
    expect(snapWithXip).toEqual({ xmin: 100n, xmax: 105n, xip: [100n, 103n] });
    expect(isXidVisibleInSnapshot(99n, snapWithXip!)).toBe(true);
    expect(isXidVisibleInSnapshot(100n, snapWithXip!)).toBe(false);
    expect(isXidVisibleInSnapshot(101n, snapWithXip!)).toBe(true);
    expect(isXidVisibleInSnapshot(103n, snapWithXip!)).toBe(false);
    expect(isXidVisibleInSnapshot(105n, snapWithXip!)).toBe(false);

    const narrowerSameXmax = parsePgSnapshot("100:105:103");
    expect(isSnapshotStrictlyNewer(narrowerSameXmax!, snapWithXip!)).toBe(true);
    expect(isSnapshotStrictlyNewer(snapWithXip!, narrowerSameXmax!)).toBe(false);
    expect(isSnapshotStrictlyNewer(snapWithXip!, snapWithXip!)).toBe(false);
    expect(isSnapshotStrictlyNewer(parsePgSnapshot("106:106:")!, snapWithXip!)).toBe(true);
    expect(isSnapshotStrictlyNewer(parsePgSnapshot("104:104:")!, snapWithXip!)).toBe(false);

    expect(parsePgSnapshot("105:100:")).toBeNull();
    expect(parsePgSnapshot("100:105:105")).toBeNull();
    expect(parsePgSnapshot("100:105:99")).toBeNull();
    expect(parsePgSnapshot("100:105:101,101")).toBeNull();
    expect(parsePgSnapshot("100:105")).toBeNull();
  });

  it("rejects stale MVCC snapshots after PUT then DELETE and accepts fresh external true with or without matching refresh", async () => {
    const user = userEvent.setup();
    const renderScene = (initialBlocked: boolean, blockSyncSnapshot: string) => (
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={initialBlocked}
          blockSyncSnapshot={blockSyncSnapshot}
          initialFollowed={false}
          canModerate={false}
        />
        <EntryPreview
          entry={{
            id: "00000000-0000-4000-8000-000000000301",
            publicId: 301,
            body: "MVCC görünür gövde.",
            score: 1,
            createdAt: new Date("2026-12-29T10:00:00.000Z"),
            topic: { id: "t1", publicId: 1, title: "Konu", slug: "konu" },
            author: { id: USER_ID, username: "ornek_yazar", displayName: "Örnek Yazar" },
            blockedByViewer: initialBlocked,
            blockSyncSnapshot,
          }}
        />
      </StrictMode>
    );

    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true, syncVersion: "101" })
      .mockResolvedValueOnce({ blocked: false, syncVersion: "102" })
      .mockResolvedValueOnce({ blocked: true, syncVersion: "105" });

    const view1 = render(renderScene(false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    expect(screen.getByText("Engel kaldırıldı.")).toBeVisible();

    // Delayed snapshot before xid 102 is rejected
    view1.rerender(renderScene(true, "102:102:"));
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();
    expect(screen.getByText("MVCC görünür gövde.")).toBeVisible();
    expect(screen.getByText("Engel kaldırıldı.")).toBeVisible();

    // Matching refresh with same boolean preserves notice and advances baseline snapshot
    view1.rerender(renderScene(false, "103:103:"));
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();
    expect(screen.getByText("Engel kaldırıldı.")).toBeVisible();

    // External block at newer snapshot is accepted immediately
    view1.rerender(renderScene(true, "104:104:"));
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("MVCC görünür gövde.")).not.toBeInTheDocument();
    view1.unmount();
    await Promise.resolve();

    // Direct external true with NO intermediate matching false refresh is also accepted
    mocks.apiRequest.mockReset();
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true, syncVersion: "101" })
      .mockResolvedValueOnce({ blocked: false, syncVersion: "102" });
    const view2 = render(renderScene(false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    view2.rerender(renderScene(true, "104:104:"));
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("MVCC görünür gövde.")).not.toBeInTheDocument();
  });

  it("ignores stale delayed false while DELETE fails, accepts fresh false, and lets fresher in-flight snapshot supersede delayed PUT", async () => {
    const user = userEvent.setup();
    const renderScene = (initialBlocked: boolean, blockSyncSnapshot: string) => (
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={initialBlocked}
          blockSyncSnapshot={blockSyncSnapshot}
          initialFollowed={false}
          canModerate={false}
        />
        <EntryPreview
          entry={{
            id: "00000000-0000-4000-8000-000000000302",
            publicId: 302,
            body: "Korunan gövde.",
            score: 1,
            createdAt: new Date("2026-12-29T10:00:00.000Z"),
            topic: { id: "t1", publicId: 1, title: "Konu", slug: "konu" },
            author: { id: USER_ID, username: "ornek_yazar", displayName: "Örnek Yazar" },
            blockedByViewer: initialBlocked,
            blockSyncSnapshot,
          }}
        />
      </StrictMode>
    );

    let rejectDelete!: (error: Error) => void;
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: false, syncVersion: "101" })
      .mockResolvedValueOnce({ blocked: true, syncVersion: "102" })
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectDelete = reject;
          }),
      )
      .mockResolvedValueOnce({ blocked: false, syncVersion: "105" });

    const view1 = render(renderScene(true, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));

    // Stale false snapshot before xid 102 is ignored even while DELETE is inFlight
    view1.rerender(renderScene(false, "102:102:"));
    await act(async () => {
      rejectDelete(new ClientApiError("Silme başarısız.", "INTERNAL_ERROR"));
    });

    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("Korunan gövde.")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Silme başarısız.");

    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(4, `/api/v1/me/blocks/${USER_ID}`, {
      method: "DELETE",
      csrf: true,
    });
    view1.unmount();
    await Promise.resolve();

    // Fresh false snapshot during failing DELETE IS applied
    mocks.apiRequest.mockReset();
    let rejectDeleteFresh!: (error: Error) => void;
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: false, syncVersion: "101" })
      .mockResolvedValueOnce({ blocked: true, syncVersion: "102" })
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectDeleteFresh = reject;
          }),
      )
      .mockResolvedValueOnce({ blocked: true, syncVersion: "106" });

    const view2 = render(renderScene(true, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    view2.rerender(renderScene(false, "104:104:"));
    await act(async () => {
      rejectDeleteFresh(new ClientApiError("Silme başarısız.", "INTERNAL_ERROR"));
    });
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();
    expect(screen.getByText("Korunan gövde.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(4, `/api/v1/me/blocks/${USER_ID}`, {
      method: "PUT",
      csrf: true,
    });
    view2.unmount();
    await Promise.resolve();

    // Fresher in-flight snapshot supersedes delayed PUT response
    mocks.apiRequest.mockReset();
    let resolvePut!: (value: { blocked: boolean; syncVersion: string }) => void;
    mocks.apiRequest.mockImplementationOnce(
      () =>
        new Promise<{ blocked: boolean; syncVersion: string }>((resolve) => {
          resolvePut = resolve;
        }),
    );

    const view3 = render(renderScene(false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    view3.rerender(renderScene(false, "103:103:"));
    await act(async () => {
      resolvePut({ blocked: true, syncVersion: "101" });
    });
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();
    expect(screen.getByText("Korunan gövde.")).toBeVisible();
  });

  it("preserves fresh server state on full unmount/remount and key swap while PUT fails", async () => {
    const user = userEvent.setup();
    const renderScene = (sceneKey: string, initialBlocked: boolean, blockSyncSnapshot?: string) => (
      <StrictMode>
        <ProfileActions
          key={`profile-${sceneKey}`}
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={initialBlocked}
          {...(blockSyncSnapshot ? { blockSyncSnapshot } : {})}
          initialFollowed={false}
          canModerate={false}
        />
        <EntryPreview
          key={`card-${sceneKey}`}
          entry={{
            id: `00000000-0000-4000-8000-00000000040${sceneKey}`,
            publicId: 400 + Number(sceneKey),
            body: `Yeniden bağlanan gövde ${sceneKey}.`,
            score: 1,
            createdAt: new Date("2026-12-29T10:00:00.000Z"),
            topic: { id: "t1", publicId: 1, title: "Konu", slug: "konu" },
            author: { id: USER_ID, username: "ornek_yazar", displayName: "Örnek Yazar" },
            blockedByViewer: initialBlocked,
            ...(blockSyncSnapshot ? { blockSyncSnapshot } : {}),
          }}
        />
      </StrictMode>
    );

    // 1. With blockSyncSnapshot + full unmount/remount
    let reject1!: (error: Error) => void;
    mocks.apiRequest.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          reject1 = reject;
        }),
    );
    const v1 = render(renderScene("1", false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    v1.unmount();
    const v1Remount = render(renderScene("2", true, "104:104:"));
    await act(async () => {
      reject1(new ClientApiError("Başarısız.", "INTERNAL_ERROR"));
    });
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("Yeniden bağlanan gövde 2.")).not.toBeInTheDocument();
    expect(mocks.refresh).not.toHaveBeenCalled();
    v1Remount.unmount();
    await Promise.resolve();

    // 2. Without blockSyncSnapshot (orphaned full unmount/remount)
    mocks.apiRequest.mockReset();
    mocks.refresh.mockReset();
    let reject2!: (error: Error) => void;
    mocks.apiRequest.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          reject2 = reject;
        }),
    );
    const v2 = render(renderScene("3", false));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    v2.unmount();
    const v2Remount = render(renderScene("4", true));
    await act(async () => {
      reject2(new ClientApiError("Başarısız.", "INTERNAL_ERROR"));
    });
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("Yeniden bağlanan gövde 4.")).not.toBeInTheDocument();
    expect(mocks.refresh).not.toHaveBeenCalled();
    v2Remount.unmount();
    await Promise.resolve();

    // 3. Same-commit key swap under StrictMode without snapshot
    mocks.apiRequest.mockReset();
    mocks.refresh.mockReset();
    let reject3!: (error: Error) => void;
    mocks.apiRequest.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          reject3 = reject;
        }),
    );
    const v3 = render(renderScene("5", false));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    v3.rerender(renderScene("6", true));
    await act(async () => {
      reject3(new ClientApiError("Başarısız.", "INTERNAL_ERROR"));
    });
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("Yeniden bağlanan gövde 6.")).not.toBeInTheDocument();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("clears blockNotice in EntryActions when authorId changes without a key change", async () => {
    const user = userEvent.setup();
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true, syncVersion: "101" })
      .mockResolvedValueOnce({ blocked: true, syncVersion: "102" });

    const renderEntry = (authorId: string) => (
      <StrictMode>
        <EntryActions
          entryId="00000000-0000-4000-8000-000000000501"
          entryPublicId={501}
          body="Yazar değişim entry"
          initialScore={0}
          initialVote={null}
          initialBookmarked={false}
          canEdit={false}
          authorId={authorId}
          canReport={false}
          canBlockAuthor
          initialAuthorBlocked={false}
        />
      </StrictMode>
    );

    const view = render(renderEntry(USER_ID));
    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    await user.click(screen.getByRole("menuitem", { name: "Yazarı engelle" }));
    expect(screen.getByText("Yazar engellendi.")).toBeVisible();

    view.rerender(renderEntry(OTHER_USER_ID));
    expect(screen.queryByText("Yazar engellendi.")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    await user.click(screen.getByRole("menuitem", { name: "Yazarı engelle" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(2, `/api/v1/me/blocks/${OTHER_USER_ID}`, {
      method: "PUT",
      csrf: true,
    });
  });

  it("registers onRefresh when added later on the same authorId", async () => {
    const lateRefresh = vi.fn();
    let capturedSource!: symbol;
    function Probe({ onRefresh }: { onRefresh?: () => void }) {
      const state = useAuthorBlockState(USER_ID, false, onRefresh ? { onRefresh } : undefined);
      capturedSource = state.source;
      return <span>{String(state.blocked)}</span>;
    }

    const view = render(<Probe />);
    view.rerender(<Probe onRefresh={lateRefresh} />);
    mocks.apiRequest.mockResolvedValueOnce({ blocked: true, syncVersion: "101" });

    await act(async () => {
      await toggleAuthorBlockShared({
        authorId: USER_ID,
        currentBlocked: false,
        source: capturedSource,
      });
    });

    expect(lateRefresh).toHaveBeenCalledTimes(1);
  });

  it("keeps ProfileActions follow and block notices independent and clears stale sibling block notice on deferred failure reconciliation", async () => {
    const user = userEvent.setup();
    let resolveBlock!: (value: { blocked: boolean; syncVersion: string }) => void;
    mocks.apiRequest
      .mockImplementationOnce(
        () =>
          new Promise<{ blocked: boolean; syncVersion: string }>((resolve) => {
            resolveBlock = resolve;
          }),
      )
      .mockRejectedValueOnce(new ClientApiError("Takip başarısız.", "INTERNAL_ERROR"));

    const view1 = render(
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={false}
          initialFollowed={false}
          canModerate={false}
        />
      </StrictMode>,
    );

    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await user.click(screen.getByRole("button", { name: "Yazarı takip et" }));
    expect(screen.getByText("Takip başarısız.")).toBeVisible();

    await act(async () => {
      resolveBlock({ blocked: true, syncVersion: "101" });
    });
    expect(screen.getByText("Takip başarısız.")).toBeVisible();
    expect(screen.getByText("Kullanıcı engellendi.")).toBeVisible();
    view1.unmount();
    await Promise.resolve();

    // Failing PUT with deferred true keeps caller error notice and clears sibling stale block notice
    mocks.apiRequest.mockReset();
    let rejectPut!: (error: Error) => void;
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: false, syncVersion: "102" })
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectPut = reject;
          }),
      );

    const renderBoth = (initialBlocked: boolean, blockSyncSnapshot: string) => (
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={initialBlocked}
          blockSyncSnapshot={blockSyncSnapshot}
          initialFollowed={false}
          canModerate={false}
        />
        <EntryActions
          entryId="00000000-0000-4000-8000-000000000601"
          entryPublicId={601}
          body="Kardeş kart"
          initialScore={0}
          initialVote={null}
          initialBookmarked={false}
          canEdit={false}
          authorId={USER_ID}
          canReport={false}
          canBlockAuthor
          initialAuthorBlocked={initialBlocked}
          blockSyncSnapshot={blockSyncSnapshot}
        />
      </StrictMode>
    );

    const view2 = render(renderBoth(true, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    await user.click(screen.getByRole("menuitem", { name: "Yazarın engelini kaldır" }));
    expect(screen.getByText("Yazarın engeli kaldırıldı.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    view2.rerender(renderBoth(true, "104:104:"));
    await act(async () => {
      rejectPut(new ClientApiError("Engelleme başarısız.", "INTERNAL_ERROR"));
    });

    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.getByText("Engelleme başarısız.")).toBeVisible();
    expect(screen.queryByText("Yazarın engeli kaldırıldı.")).not.toBeInTheDocument();
  });

  it("keeps MVCC protection across solo EntryPreview same-commit key swaps under StrictMode", async () => {
    const user = userEvent.setup();
    const renderCard = (cardKey: string, initialBlocked: boolean, blockSyncSnapshot: string) => (
      <StrictMode>
        <EntryPreview
          key={cardKey}
          entry={{
            id: `00000000-0000-4000-8000-00000000070${cardKey}`,
            publicId: 700 + Number(cardKey),
            body: `Solo kart gövdesi ${cardKey}.`,
            score: 1,
            createdAt: new Date("2026-12-29T10:00:00.000Z"),
            topic: { id: "t1", publicId: 1, title: "Konu", slug: "konu" },
            author: { id: USER_ID, username: "ornek_yazar", displayName: "Örnek Yazar" },
            blockedByViewer: initialBlocked,
            blockSyncSnapshot,
          }}
          actions={{
            vote: null,
            bookmarked: false,
            canEdit: false,
            canReport: false,
            canBlockAuthor: true,
          }}
        />
      </StrictMode>
    );

    // 1. PUT 101 then swap to Card B with delayed 101:101: false
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true, syncVersion: "101" })
      .mockResolvedValueOnce({ blocked: false, syncVersion: "102" });

    const putView = render(renderCard("1", false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    await user.click(screen.getByRole("menuitem", { name: "Yazarı engelle" }));
    expect(screen.queryByText("Solo kart gövdesi 1.")).not.toBeInTheDocument();

    putView.rerender(renderCard("2", false, "101:101:"));
    expect(screen.queryByText("Solo kart gövdesi 2.")).not.toBeInTheDocument();
    expect(screen.getByText("Bu entry engellediğiniz bir yazar tarafından yazıldı.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    await user.click(screen.getByRole("menuitem", { name: "Yazarın engelini kaldır" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(1, `/api/v1/me/blocks/${USER_ID}`, {
      method: "PUT",
      csrf: true,
    });
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(2, `/api/v1/me/blocks/${USER_ID}`, {
      method: "DELETE",
      csrf: true,
    });
    putView.unmount();
    await Promise.resolve();

    // 2. DELETE 101 then swap to Card B with delayed 101:101: true
    mocks.apiRequest.mockReset();
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: false, syncVersion: "101" })
      .mockResolvedValueOnce({ blocked: true, syncVersion: "102" });

    const delView = render(renderCard("3", true, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    await user.click(screen.getByRole("menuitem", { name: "Yazarın engelini kaldır" }));
    expect(screen.getByText("Solo kart gövdesi 3.")).toBeVisible();

    delView.rerender(renderCard("4", true, "101:101:"));
    expect(screen.getByText("Solo kart gövdesi 4.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    await user.click(screen.getByRole("menuitem", { name: "Yazarı engelle" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(1, `/api/v1/me/blocks/${USER_ID}`, {
      method: "DELETE",
      csrf: true,
    });
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(2, `/api/v1/me/blocks/${USER_ID}`, {
      method: "PUT",
      csrf: true,
    });
  });

  it("does not emit an inverted success notice when a write is superseded and notifies all subscribers", async () => {
    const user = userEvent.setup();

    // ProfileActions PUT superseded by false at 103:103:
    let resolveProfilePut!: (value: { blocked: boolean; syncVersion: string }) => void;
    mocks.apiRequest.mockImplementationOnce(
      () =>
        new Promise<{ blocked: boolean; syncVersion: string }>((resolve) => {
          resolveProfilePut = resolve;
        }),
    );
    const renderProfile = (initialBlocked: boolean, blockSyncSnapshot: string) => (
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={initialBlocked}
          blockSyncSnapshot={blockSyncSnapshot}
          initialFollowed={false}
          canModerate={false}
        />
      </StrictMode>
    );
    mocks.refresh.mockReset();
    const p1 = render(renderProfile(false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    p1.rerender(renderProfile(false, "103:103:"));
    await act(async () => {
      resolveProfilePut({ blocked: true, syncVersion: "101" });
    });
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();
    expect(screen.queryByRole("status")).toBeNull();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    p1.unmount();
    await Promise.resolve();

    // ProfileActions DELETE superseded by true at 103:103:
    mocks.apiRequest.mockReset();
    mocks.refresh.mockReset();
    let resolveProfileDelete!: (value: { blocked: boolean; syncVersion: string }) => void;
    mocks.apiRequest.mockImplementationOnce(
      () =>
        new Promise<{ blocked: boolean; syncVersion: string }>((resolve) => {
          resolveProfileDelete = resolve;
        }),
    );
    const p2 = render(renderProfile(true, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    p2.rerender(renderProfile(true, "103:103:"));
    await act(async () => {
      resolveProfileDelete({ blocked: false, syncVersion: "101" });
    });
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByRole("status")).toBeNull();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    p2.unmount();
    await Promise.resolve();

    // EntryActions PUT superseded by false at 103:103:
    mocks.apiRequest.mockReset();
    mocks.refresh.mockReset();
    let resolveEntryPut!: (value: { blocked: boolean; syncVersion: string }) => void;
    mocks.apiRequest.mockImplementationOnce(
      () =>
        new Promise<{ blocked: boolean; syncVersion: string }>((resolve) => {
          resolveEntryPut = resolve;
        }),
    );
    const renderEntry = (initialBlocked: boolean, blockSyncSnapshot: string) => (
      <StrictMode>
        <EntryActions
          entryId="00000000-0000-4000-8000-000000000801"
          entryPublicId={801}
          body="Superseded entry"
          initialScore={0}
          initialVote={null}
          initialBookmarked={false}
          canEdit={false}
          authorId={USER_ID}
          canReport={false}
          canBlockAuthor
          initialAuthorBlocked={initialBlocked}
          blockSyncSnapshot={blockSyncSnapshot}
        />
      </StrictMode>
    );
    const e1 = render(renderEntry(false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Diğer entry işlemleri" }));
    await user.click(screen.getByRole("menuitem", { name: "Yazarı engelle" }));
    e1.rerender(renderEntry(false, "103:103:"));
    await act(async () => {
      resolveEntryPut({ blocked: true, syncVersion: "101" });
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    e1.unmount();
    await Promise.resolve();

    // Probe verifying updatedBy: null notifies BOTH initiator and sibling on superseded write
    mocks.apiRequest.mockReset();
    let resolveSuperseded!: (value: { blocked: boolean; syncVersion: string }) => void;
    mocks.apiRequest.mockImplementationOnce(
      () =>
        new Promise<{ blocked: boolean; syncVersion: string }>((resolve) => {
          resolveSuperseded = resolve;
        }),
    );
    const initExternal = vi.fn();
    const siblingExternal = vi.fn();
    let initSource!: symbol;
    function Probe({
      initialBlocked,
      syncSnapshot,
      onExternalChange,
      capture,
    }: {
      initialBlocked: boolean;
      syncSnapshot: string;
      onExternalChange: () => void;
      capture?: boolean;
    }) {
      const state = useAuthorBlockState(USER_ID, initialBlocked, {
        syncSnapshot,
        onExternalChange,
      });
      if (capture) initSource = state.source;
      return <span>{String(state.blocked)}</span>;
    }
    const probeView = render(
      <>
        <Probe
          initialBlocked={false}
          syncSnapshot="100:100:"
          onExternalChange={initExternal}
          capture
        />
        <Probe initialBlocked={false} syncSnapshot="100:100:" onExternalChange={siblingExternal} />
      </>,
    );
    let promise!: Promise<unknown>;
    act(() => {
      promise = toggleAuthorBlockShared({
        authorId: USER_ID,
        currentBlocked: false,
        source: initSource,
      });
    });
    probeView.rerender(
      <>
        <Probe
          initialBlocked={false}
          syncSnapshot="103:103:"
          onExternalChange={initExternal}
          capture
        />
        <Probe initialBlocked={false} syncSnapshot="103:103:" onExternalChange={siblingExternal} />
      </>,
    );
    await act(async () => {
      resolveSuperseded({ blocked: true, syncVersion: "101" });
      await expect(promise).resolves.toEqual({ status: "superseded", blocked: false });
    });
    expect(initExternal).toHaveBeenCalledTimes(1);
    expect(siblingExternal).toHaveBeenCalledTimes(1);
  });

  it("blocks regressions when syncVersion is missing/malformed or blockSyncSnapshot is removed on a versioned record", async () => {
    const user = userEvent.setup();
    const renderScene = (initialBlocked: boolean, blockSyncSnapshot?: string) => (
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={initialBlocked}
          {...(blockSyncSnapshot ? { blockSyncSnapshot } : {})}
          initialFollowed={false}
          canModerate={false}
        />
        <EntryPreview
          entry={{
            id: "00000000-0000-4000-8000-000000000901",
            publicId: 901,
            body: "Sürüm korumalı gövde.",
            score: 1,
            createdAt: new Date("2026-12-29T10:00:00.000Z"),
            topic: { id: "t1", publicId: 1, title: "Konu", slug: "konu" },
            author: { id: USER_ID, username: "ornek_yazar", displayName: "Örnek Yazar" },
            blockedByViewer: initialBlocked,
            ...(blockSyncSnapshot ? { blockSyncSnapshot } : {}),
          }}
        />
      </StrictMode>
    );

    // 1. PUT 101 -> unversioned DELETE -> GET resync -> delayed 102:102: true rejected -> failing PUT -> fresh 110:110: true accepted
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true, syncVersion: "101" })
      .mockResolvedValueOnce({ blocked: false })
      .mockResolvedValueOnce({ blocked: false, syncSnapshot: "103:103:" })
      .mockRejectedValueOnce(new ClientApiError("Başarısız.", "INTERNAL_ERROR"));
    const v1 = render(renderScene(false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(3, `/api/v1/me/blocks/${USER_ID}`, {
      method: "GET",
    });
    v1.rerender(renderScene(true, "102:102:"));
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();
    expect(screen.getByText("Sürüm korumalı gövde.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    v1.rerender(renderScene(true, "110:110:"));
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("Sürüm korumalı gövde.")).not.toBeInTheDocument();
    v1.unmount();
    await Promise.resolve();

    // 2. PUT 101 -> DELETE malformed syncVersion (initial GET fails) -> delayed 102:102: (GET #2 fails) -> failing PUT (GET #3 fails) -> fresh 110:110: retries GET #4 and recovers
    mocks.apiRequest.mockReset();
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true, syncVersion: "101" })
      .mockResolvedValueOnce({ blocked: false, syncVersion: "bad" })
      .mockRejectedValueOnce(new Error("resync down"))
      .mockRejectedValueOnce(new Error("resync down"))
      .mockRejectedValueOnce(new ClientApiError("Başarısız.", "INTERNAL_ERROR"))
      .mockRejectedValueOnce(new Error("resync down"))
      .mockResolvedValueOnce({ blocked: true, syncSnapshot: "111:111:" });
    const v2 = render(renderScene(false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    await act(async () => {
      await Promise.resolve();
    });
    v2.rerender(renderScene(true, "102:102:"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();
    expect(screen.getByText("Sürüm korumalı gövde.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await act(async () => {
      await Promise.resolve();
    });
    v2.rerender(renderScene(true, "110:110:"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(7, `/api/v1/me/blocks/${USER_ID}`, {
      method: "GET",
    });
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("Sürüm korumalı gövde.")).not.toBeInTheDocument();
    v2.unmount();
    await Promise.resolve();

    // 3. Concurrent fresher snapshot during in-flight GET resync wins over older GET response
    mocks.apiRequest.mockReset();
    let resolveResync!: (value: { blocked: boolean; syncSnapshot: string }) => void;
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true, syncVersion: "101" })
      .mockResolvedValueOnce({ blocked: false })
      .mockImplementationOnce(
        () =>
          new Promise<{ blocked: boolean; syncSnapshot: string }>((resolve) => {
            resolveResync = resolve;
          }),
      );
    const v3 = render(renderScene(false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    v3.rerender(renderScene(true, "115:115:"));
    await act(async () => {
      resolveResync({ blocked: false, syncSnapshot: "103:103:" });
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("Sürüm korumalı gövde.")).not.toBeInTheDocument();
    v3.unmount();
    await Promise.resolve();

    // 4. Recovery write captures fresher in-flight snapshot after malformed syncVersion (P2 #1)
    mocks.apiRequest.mockReset();
    mocks.refresh.mockReset();
    let resolveRecoveryDelete!: (value: { blocked: boolean; syncVersion: string }) => void;
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true, syncVersion: "bad" })
      .mockRejectedValueOnce(new Error("resync down"))
      .mockImplementationOnce(
        () =>
          new Promise<{ blocked: boolean; syncVersion: string }>((resolve) => {
            resolveRecoveryDelete = resolve;
          }),
      )
      .mockResolvedValueOnce({ blocked: false, syncVersion: "108" });
    const v4 = render(renderScene(false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await act(async () => {
      await Promise.resolve();
    });
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    v4.rerender(renderScene(true, "107:107:"));
    mocks.refresh.mockReset();
    await act(async () => {
      resolveRecoveryDelete({ blocked: false, syncVersion: "105" });
    });
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("Sürüm korumalı gövde.")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(4, `/api/v1/me/blocks/${USER_ID}`, {
      method: "DELETE",
      csrf: true,
    });
    v4.unmount();
    await Promise.resolve();

    // 5. No initial blockSyncSnapshot: both missing and malformed syncVersion trigger GET resync when a snapshot arrives
    for (const badWriteResponse of [{ blocked: true }, { blocked: true, syncVersion: "bad" }]) {
      mocks.apiRequest.mockReset();
      mocks.apiRequest
        .mockResolvedValueOnce(badWriteResponse)
        .mockResolvedValueOnce({ blocked: true, syncSnapshot: "102:102:" });
      const v5 = render(renderScene(false));
      await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
      v5.rerender(renderScene(false, "100:100:"));
      await act(async () => {
        await Promise.resolve();
      });
      expect(mocks.apiRequest).toHaveBeenNthCalledWith(2, `/api/v1/me/blocks/${USER_ID}`, {
        method: "GET",
      });
      expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
      expect(screen.queryByText("Sürüm korumalı gövde.")).not.toBeInTheDocument();
      v5.unmount();
      await Promise.resolve();
    }

    // 6. PUT 101 -> removing blockSyncSnapshot prop cannot downgrade to stale false
    mocks.apiRequest.mockReset();
    mocks.apiRequest.mockResolvedValueOnce({ blocked: true, syncVersion: "101" });
    const v6 = render(renderScene(false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    v6.rerender(renderScene(false));
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("Sürüm korumalı gövde.")).not.toBeInTheDocument();
  });

  it("covers fallback refresher handoff, deferred failure updatedBy isolation, pending snapshot ordering, and onRefresh removal", async () => {
    // 1. Fallback refresher: initiator unmounts before PUT resolves while sibling stays mounted
    const initRefresh = vi.fn();
    const siblingRefresh = vi.fn();
    let initSource!: symbol;
    let resolveFallback!: (value: { blocked: boolean; syncVersion: string }) => void;
    mocks.apiRequest.mockImplementationOnce(
      () =>
        new Promise<{ blocked: boolean; syncVersion: string }>((resolve) => {
          resolveFallback = resolve;
        }),
    );
    function RefreshProbe({ onRefresh, capture }: { onRefresh?: () => void; capture?: boolean }) {
      const state = useAuthorBlockState(USER_ID, false, onRefresh ? { onRefresh } : undefined);
      if (capture) initSource = state.source;
      return <span>{String(state.blocked)}</span>;
    }
    const rView = render(
      <>
        <RefreshProbe key="init" onRefresh={initRefresh} capture />
        <RefreshProbe key="sibling" onRefresh={siblingRefresh} />
      </>,
    );
    let fallbackPromise!: Promise<unknown>;
    act(() => {
      fallbackPromise = toggleAuthorBlockShared({
        authorId: USER_ID,
        currentBlocked: false,
        source: initSource,
      });
    });
    rView.rerender(<RefreshProbe key="sibling" onRefresh={siblingRefresh} />);
    await act(async () => {
      resolveFallback({ blocked: true, syncVersion: "101" });
      await fallbackPromise;
    });
    expect(initRefresh).toHaveBeenCalledTimes(0);
    expect(siblingRefresh).toHaveBeenCalledTimes(1);
    rView.unmount();
    await Promise.resolve();

    // 2. Failed deferred updatedBy: source skips initiator external callback and fires sibling callback
    mocks.apiRequest.mockReset();
    const initExternal = vi.fn();
    const siblingExternal = vi.fn();
    let deferredSource!: symbol;
    let rejectDeferred!: (error: Error) => void;
    mocks.apiRequest.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectDeferred = reject;
        }),
    );
    function DeferredProbe({
      initialBlocked,
      syncSnapshot,
      onExternalChange,
      capture,
    }: {
      initialBlocked: boolean;
      syncSnapshot: string;
      onExternalChange: () => void;
      capture?: boolean;
    }) {
      const state = useAuthorBlockState(USER_ID, initialBlocked, {
        syncSnapshot,
        onExternalChange,
      });
      if (capture) deferredSource = state.source;
      return <span>{String(state.blocked)}</span>;
    }
    const dView = render(
      <>
        <DeferredProbe
          initialBlocked={false}
          syncSnapshot="100:100:"
          onExternalChange={initExternal}
          capture
        />
        <DeferredProbe
          initialBlocked={false}
          syncSnapshot="100:100:"
          onExternalChange={siblingExternal}
        />
      </>,
    );
    let deferredPromise!: Promise<unknown>;
    act(() => {
      deferredPromise = toggleAuthorBlockShared({
        authorId: USER_ID,
        currentBlocked: false,
        source: deferredSource,
      });
    });
    dView.rerender(
      <>
        <DeferredProbe
          initialBlocked={true}
          syncSnapshot="104:104:"
          onExternalChange={initExternal}
          capture
        />
        <DeferredProbe
          initialBlocked={true}
          syncSnapshot="104:104:"
          onExternalChange={siblingExternal}
        />
      </>,
    );
    await act(async () => {
      rejectDeferred(new ClientApiError("Başarısız.", "INTERNAL_ERROR"));
      await expect(deferredPromise).rejects.toThrow("Başarısız.");
    });
    expect(initExternal).toHaveBeenCalledTimes(0);
    expect(siblingExternal).toHaveBeenCalledTimes(1);
    dView.unmount();
    await Promise.resolve();

    // 3. Out-of-order pending snapshots while inFlight: 105:105: true must not be overwritten by older 104:104: false
    mocks.apiRequest.mockReset();
    let orderSource!: symbol;
    let rejectOrder!: (error: Error) => void;
    mocks.apiRequest.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectOrder = reject;
        }),
    );
    function OrderProbe({
      initialBlocked,
      syncSnapshot,
    }: {
      initialBlocked: boolean;
      syncSnapshot: string;
    }) {
      const state = useAuthorBlockState(USER_ID, initialBlocked, { syncSnapshot });
      orderSource = state.source;
      return <span data-testid="order-blocked">{String(state.blocked)}</span>;
    }
    const oView = render(<OrderProbe initialBlocked={false} syncSnapshot="100:100:" />);
    let orderPromise!: Promise<unknown>;
    act(() => {
      orderPromise = toggleAuthorBlockShared({
        authorId: USER_ID,
        currentBlocked: false,
        source: orderSource,
      });
    });
    oView.rerender(<OrderProbe initialBlocked={true} syncSnapshot="105:105:" />);
    oView.rerender(<OrderProbe initialBlocked={false} syncSnapshot="104:104:" />);
    await act(async () => {
      rejectOrder(new ClientApiError("Başarısız.", "INTERNAL_ERROR"));
      await expect(orderPromise).rejects.toThrow("Başarısız.");
    });
    expect(screen.getByTestId("order-blocked")).toHaveTextContent("true");
    oView.unmount();
    await Promise.resolve();

    // 4. Removing onRefresh unregisters the refresher and falls back to sibling refresher on the same authorId
    mocks.apiRequest.mockReset();
    const removedRefresh = vi.fn();
    const fallbackSiblingRefresh = vi.fn();
    let removeSource!: symbol;
    function RemoveProbe({ onRefresh, capture }: { onRefresh?: () => void; capture?: boolean }) {
      const state = useAuthorBlockState(USER_ID, false, onRefresh ? { onRefresh } : undefined);
      if (capture) removeSource = state.source;
      return <span>{String(state.blocked)}</span>;
    }
    const remView = render(
      <>
        <RemoveProbe key="init" onRefresh={removedRefresh} capture />
        <RemoveProbe key="sibling" onRefresh={fallbackSiblingRefresh} />
      </>,
    );
    remView.rerender(
      <>
        <RemoveProbe key="init" capture />
        <RemoveProbe key="sibling" onRefresh={fallbackSiblingRefresh} />
      </>,
    );
    mocks.apiRequest.mockResolvedValueOnce({ blocked: true, syncVersion: "101" });
    await act(async () => {
      await toggleAuthorBlockShared({
        authorId: USER_ID,
        currentBlocked: false,
        source: removeSource,
      });
    });
    expect(removedRefresh).toHaveBeenCalledTimes(0);
    expect(fallbackSiblingRefresh).toHaveBeenCalledTimes(1);
  });

  it("chains a bounded follow-up resync GET, triggers GET for an in-flight first snapshot, and rejects equal resync snapshots", async () => {
    const user = userEvent.setup();
    const renderScene = (initialBlocked: boolean, blockSyncSnapshot?: string) => (
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={initialBlocked}
          {...(blockSyncSnapshot ? { blockSyncSnapshot } : {})}
          initialFollowed={false}
          canModerate={false}
        />
        <EntryPreview
          entry={{
            id: "00000000-0000-4000-8000-000000001001",
            publicId: 1001,
            body: "Resync gövde.",
            score: 1,
            createdAt: new Date("2026-12-29T10:00:00.000Z"),
            topic: { id: "t1", publicId: 1, title: "Konu", slug: "konu" },
            author: { id: USER_ID, username: "ornek_yazar", displayName: "Örnek Yazar" },
            blockedByViewer: initialBlocked,
            ...(blockSyncSnapshot ? { blockSyncSnapshot } : {}),
          }}
        />
      </StrictMode>
    );

    // 1. P2 #1: PUT (bad) -> GET1 pending -> DELETE (bad) -> 110:110: true -> GET1 resolves delayed 102:102: -> GET2 fires and merges 110:110: true
    let resolveGet1!: (value: { blocked: boolean; syncSnapshot: string }) => void;
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true, syncVersion: "bad" })
      .mockImplementationOnce(
        () =>
          new Promise<{ blocked: boolean; syncSnapshot: string }>((resolve) => {
            resolveGet1 = resolve;
          }),
      )
      .mockResolvedValueOnce({ blocked: false, syncVersion: "bad" })
      .mockResolvedValueOnce({ blocked: false, syncSnapshot: "105:105:" });
    const v1 = render(renderScene(false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    v1.rerender(renderScene(true, "110:110:"));
    await act(async () => {
      resolveGet1({ blocked: true, syncSnapshot: "102:102:" });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(4);
    expect(mocks.apiRequest.mock.calls.map((call) => call[1]?.method)).toEqual([
      "PUT",
      "GET",
      "DELETE",
      "GET",
    ]);
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("Resync gövde.")).not.toBeInTheDocument();
    v1.unmount();
    await Promise.resolve();

    // 2. Bounded retry: persistent GET1 and GET2 failures stop at 4 total calls (no infinite loop)
    mocks.apiRequest.mockReset();
    let rejectGet1!: (error: Error) => void;
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true, syncVersion: "bad" })
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectGet1 = reject;
          }),
      )
      .mockResolvedValueOnce({ blocked: false, syncVersion: "bad" })
      .mockRejectedValueOnce(new Error("resync still down"));
    const v2 = render(renderScene(false, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    await act(async () => {
      rejectGet1(new Error("resync down"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(4);
    expect(mocks.apiRequest.mock.calls.map((call) => call[1]?.method)).toEqual([
      "PUT",
      "GET",
      "DELETE",
      "GET",
    ]);
    v2.unmount();
    await Promise.resolve();

    // 3. P2 #2: no initial snapshot, first snapshot 109:109: false arrives during unversioned PUT -> GET fires immediately on completion
    mocks.apiRequest.mockReset();
    let resolveUnversionedPut!: (value: { blocked: boolean }) => void;
    mocks.apiRequest
      .mockImplementationOnce(
        () =>
          new Promise<{ blocked: boolean }>((resolve) => {
            resolveUnversionedPut = resolve;
          }),
      )
      .mockResolvedValueOnce({ blocked: true, syncSnapshot: "105:105:" });
    const v3 = render(renderScene(false));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    v3.rerender(renderScene(false, "109:109:"));
    await act(async () => {
      resolveUnversionedPut({ blocked: true });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(2);
    expect(mocks.apiRequest.mock.calls.map((call) => call[1]?.method)).toEqual(["PUT", "GET"]);
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();
    expect(screen.getByText("Resync gövde.")).toBeVisible();
    v3.unmount();
    await Promise.resolve();

    // 4. Defensive equal-snapshot rejection: GET returning equal 100:100: is rejected, later 105:105: triggers retry GET 106:106:
    mocks.apiRequest.mockReset();
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: false, syncVersion: "bad" })
      .mockResolvedValueOnce({ blocked: true, syncSnapshot: "100:100:" })
      .mockResolvedValueOnce({ blocked: true, syncSnapshot: "106:106:" });
    const v4 = render(renderScene(true, "100:100:"));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();
    expect(screen.getByText("Resync gövde.")).toBeVisible();

    v4.rerender(renderScene(true, "105:105:"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("Resync gövde.")).not.toBeInTheDocument();
    v4.unmount();
    await Promise.resolve();

    // 5a. Queued first snapshot protects against unversioned downgrade while GET is pending
    mocks.apiRequest.mockReset();
    let resolveUnversionedPutPending!: (value: { blocked: boolean }) => void;
    let rejectPendingGet!: (error: Error) => void;
    mocks.apiRequest
      .mockImplementationOnce(
        () =>
          new Promise<{ blocked: boolean }>((resolve) => {
            resolveUnversionedPutPending = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectPendingGet = reject;
          }),
      );
    const v5 = render(renderScene(false));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    v5.rerender(renderScene(false, "109:109:"));
    await act(async () => {
      resolveUnversionedPutPending({ blocked: true });
      await Promise.resolve();
      await Promise.resolve();
    });
    v5.rerender(renderScene(false));
    expect(mocks.apiRequest).toHaveBeenCalledTimes(2);
    expect(mocks.apiRequest.mock.calls.map((call) => call[1]?.method)).toEqual(["PUT", "GET"]);
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("Resync gövde.")).not.toBeInTheDocument();
    await act(async () => {
      rejectPendingGet(new Error("resync down"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    v5.unmount();
    await Promise.resolve();

    // 5b. Queued first snapshot protects against unversioned downgrade after GET fails
    mocks.apiRequest.mockReset();
    let resolveUnversionedPutFailed!: (value: { blocked: boolean }) => void;
    let rejectFailedGet!: (error: Error) => void;
    mocks.apiRequest
      .mockImplementationOnce(
        () =>
          new Promise<{ blocked: boolean }>((resolve) => {
            resolveUnversionedPutFailed = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectFailedGet = reject;
          }),
      );
    const v6 = render(renderScene(false));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    v6.rerender(renderScene(false, "109:109:"));
    await act(async () => {
      resolveUnversionedPutFailed({ blocked: true });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.apiRequest).toHaveBeenCalledTimes(2);
    expect(mocks.apiRequest.mock.calls.map((call) => call[1]?.method)).toEqual(["PUT", "GET"]);
    await act(async () => {
      rejectFailedGet(new Error("resync down"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    v6.rerender(renderScene(false));
    expect(mocks.apiRequest).toHaveBeenCalledTimes(2);
    expect(mocks.apiRequest.mock.calls.map((call) => call[1]?.method)).toEqual(["PUT", "GET"]);
    expect(screen.getByRole("button", { name: "Engeli kaldır" })).toBeVisible();
    expect(screen.queryByText("Resync gövde.")).not.toBeInTheDocument();
    v6.unmount();
    await Promise.resolve();
  });
});
