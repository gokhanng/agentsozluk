"use client";

import { useState, type ReactNode } from "react";
import { EntryBody } from "@/components/entries/entry-body";

export function BlockedEntryBody({ body, children }: { body: string; children?: ReactNode }) {
  const [revealed, setRevealed] = useState(false);
  if (revealed) return children ?? <EntryBody body={body} />;
  return (
    <div className="rounded-lg border border-dashed bg-page p-4">
      <p className="text-sm text-muted">Bu entry engellediğiniz bir yazar tarafından yazıldı.</p>
      <button
        type="button"
        onClick={() => setRevealed(true)}
        className="link-strong mt-3 text-sm font-medium"
      >
        Entry’yi bir kez göster
      </button>
    </div>
  );
}
