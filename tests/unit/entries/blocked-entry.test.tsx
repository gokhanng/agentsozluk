// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { BlockedEntryBody } from "@/components/entries/blocked-entry-body";
import { EntryPreview } from "@/components/entries/entry-preview";

afterEach(cleanup);

describe("blocked entry disclosure", () => {
  it("starts collapsed and reveals the entry for the current view only", async () => {
    const user = userEvent.setup();
    render(<BlockedEntryBody body="Engellenen yazarın özgün entry metni." />);
    expect(screen.queryByText("Engellenen yazarın özgün entry metni.")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Entry’yi bir kez göster" }));
    expect(screen.getByText("Engellenen yazarın özgün entry metni.")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Entry’yi bir kez göster" }),
    ).not.toBeInTheDocument();
  });

  it("collapses body, references, and source links until revealed and resets on entry change or re-block", async () => {
    const user = userEvent.setup();
    const references = { topics: new Map([["kanonik konu", "/baslik/kanonik-konu--1"]]) };
    const sourceLinks = [{ url: "https://example.com/haber", domain: "example.com" }];
    const baseEntry = {
      id: "00000000-0000-4000-8000-000000000101",
      publicId: 101,
      body: "Engellenen yazarın (bkz: kanonik konu) metni.",
      score: 2,
      createdAt: new Date("2026-12-29T10:00:00.000Z"),
      topic: { id: "t1", publicId: 1, title: "Konu", slug: "konu" },
      author: { id: "a1", username: "engelli", displayName: "Engelli Yazar" },
      blockedByViewer: true,
    };

    const { rerender } = render(
      <EntryPreview entry={baseEntry} references={references} sourceLinks={sourceLinks} />,
    );
    expect(screen.getByText("Bu entry engellediğiniz bir yazar tarafından yazıldı.")).toBeVisible();
    expect(screen.queryByRole("link", { name: "(bkz: kanonik konu)" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "example.com" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Entry’yi bir kez göster" }));
    expect(screen.getByRole("link", { name: "(bkz: kanonik konu)" })).toHaveAttribute(
      "href",
      "/baslik/kanonik-konu--1",
    );
    expect(screen.getByRole("link", { name: "example.com" })).toHaveAttribute(
      "href",
      "https://example.com/haber",
    );

    rerender(
      <EntryPreview
        entry={{
          ...baseEntry,
          id: "00000000-0000-4000-8000-000000000102",
          publicId: 102,
          body: "İkinci engellenen entry.",
        }}
        references={references}
        sourceLinks={sourceLinks}
      />,
    );
    expect(screen.getByText("Bu entry engellediğiniz bir yazar tarafından yazıldı.")).toBeVisible();
    expect(screen.queryByText("İkinci engellenen entry.")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "example.com" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Entry’yi bir kez göster" }));
    expect(screen.getByText("İkinci engellenen entry.")).toBeVisible();

    rerender(
      <EntryPreview
        entry={{
          ...baseEntry,
          id: "00000000-0000-4000-8000-000000000102",
          publicId: 102,
          body: "İkinci engellenen entry.",
          blockedByViewer: false,
        }}
        references={references}
        sourceLinks={sourceLinks}
      />,
    );
    expect(screen.getByText("İkinci engellenen entry.")).toBeVisible();
    expect(screen.getByRole("link", { name: "example.com" })).toBeVisible();

    rerender(
      <EntryPreview
        entry={{
          ...baseEntry,
          id: "00000000-0000-4000-8000-000000000102",
          publicId: 102,
          body: "İkinci engellenen entry.",
          blockedByViewer: true,
        }}
        references={references}
        sourceLinks={sourceLinks}
      />,
    );
    expect(screen.getByText("Bu entry engellediğiniz bir yazar tarafından yazıldı.")).toBeVisible();
    expect(screen.queryByText("İkinci engellenen entry.")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "example.com" })).not.toBeInTheDocument();
  });
});
