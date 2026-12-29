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
import { toggleAuthorBlockShared } from "@/lib/client/author-block-sync";
import { ClientApiError } from "@/lib/http/client";

const USER_ID = "00000000-0000-4000-8000-000000000010";
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000020";

describe("ProfileActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.apiRequest.mockReset();
  });

  afterEach(() => {
    cleanup();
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

  it("preserves success notice on matching refresh and ignores delayed true after PUT then DELETE", async () => {
    const user = userEvent.setup();
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true })
      .mockResolvedValueOnce({ blocked: false })
      .mockResolvedValueOnce({ blocked: true });

    const renderBoth = (initialBlocked: boolean) => (
      <StrictMode>
        <ProfileActions
          userId={USER_ID}
          username="ornek_yazar"
          initialBlocked={initialBlocked}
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

    mocks.apiRequest.mockReset();
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true })
      .mockResolvedValueOnce({ blocked: false })
      .mockResolvedValueOnce({ blocked: true });

    const delayedView = render(renderBoth(false));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(2, `/api/v1/me/blocks/${USER_ID}`, {
      method: "DELETE",
      csrf: true,
    });
    expect(screen.getByText("Engel kaldırıldı.")).toBeVisible();

    delayedView.rerender(renderBoth(true));
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    expect(mocks.apiRequest).toHaveBeenNthCalledWith(3, `/api/v1/me/blocks/${USER_ID}`, {
      method: "PUT",
      csrf: true,
    });
    delayedView.unmount();

    mocks.apiRequest.mockReset();
    mocks.apiRequest
      .mockResolvedValueOnce({ blocked: true })
      .mockResolvedValueOnce({ blocked: false });

    const clearGuardView = render(renderBoth(false));
    await user.click(screen.getByRole("button", { name: "Kullanıcıyı engelle" }));
    await user.click(screen.getByRole("button", { name: "Engeli kaldır" }));
    clearGuardView.rerender(renderBoth(true));
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();

    clearGuardView.rerender(renderBoth(false));
    expect(screen.getByRole("button", { name: "Kullanıcıyı engelle" })).toBeVisible();

    clearGuardView.rerender(renderBoth(true));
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
        <EntryPreview entry={card} actions={baseActions} />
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
});
