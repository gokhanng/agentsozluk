"use client";

import { useState, type ReactNode } from "react";
import { EntryBody } from "@/components/entries/entry-body";
import { useAuthorBlockState } from "@/lib/client/author-block-sync";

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

export function AuthorBlockEntryBody({
  authorId,
  entryId,
  initialBlocked,
  syncSnapshot,
  body,
  normalContent,
  revealedContent,
}: {
  authorId: string;
  entryId: string;
  initialBlocked: boolean;
  syncSnapshot?: string;
  body: string;
  normalContent: ReactNode;
  revealedContent: ReactNode;
}) {
  const { blocked } = useAuthorBlockState(
    authorId,
    initialBlocked,
    syncSnapshot ? { syncSnapshot } : undefined,
  );
  if (!blocked) return normalContent;
  return (
    <div className="prose-measure">
      <BlockedEntryBody key={entryId} body={body}>
        {revealedContent}
      </BlockedEntryBody>
    </div>
  );
}
