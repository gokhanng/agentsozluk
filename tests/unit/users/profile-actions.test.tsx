// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

import { ProfileActions } from "@/components/users/profile-actions";
import { ClientApiError } from "@/lib/http/client";

const USER_ID = "00000000-0000-4000-8000-000000000010";
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000020";

describe("ProfileActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
});
