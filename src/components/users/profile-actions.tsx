"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toggleAuthorBlockShared, useAuthorBlockState } from "@/lib/client/author-block-sync";
import { apiRequest, ClientApiError } from "@/lib/http/client";
import { useAppRouter } from "@/lib/navigation/app-navigation";

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function ProfileActions({
  userId,
  username,
  initialBlocked,
  blockSyncSnapshot,
  initialFollowed,
  canModerate,
}: {
  userId: string;
  username: string;
  initialBlocked: boolean;
  blockSyncSnapshot?: string;
  initialFollowed: boolean;
  canModerate: boolean;
}) {
  const router = useAppRouter();
  const [followed, setFollowed] = useState(initialFollowed);
  const [pending, setPending] = useState(false);
  const [followNotice, setFollowNotice] = useState<string>();
  const [blockNotice, setBlockNotice] = useState<string>();
  const activeUserIdRef = useRef(userId);
  const requestEpochRef = useRef(0);
  const {
    blocked,
    pending: blockPending,
    source: blockSource,
  } = useAuthorBlockState(userId, initialBlocked, {
    ...(blockSyncSnapshot ? { syncSnapshot: blockSyncSnapshot } : {}),
    onExternalChange: () => setBlockNotice(undefined),
    onRefresh: () => router.refresh(),
  });
  useIsomorphicLayoutEffect(() => {
    activeUserIdRef.current = userId;
    requestEpochRef.current += 1;
    setPending(false);
    setFollowNotice(undefined);
    setBlockNotice(undefined);
    return () => {
      requestEpochRef.current += 1;
    };
  }, [userId]);
  useEffect(() => {
    setFollowed(initialFollowed);
  }, [initialFollowed, userId]);
  const toggleBlock = async () => {
    const epoch = requestEpochRef.current;
    const targetUserId = userId;
    setBlockNotice(undefined);
    try {
      const outcome = await toggleAuthorBlockShared({
        authorId: targetUserId,
        currentBlocked: blocked,
        source: blockSource,
      });
      if (outcome.status !== "completed") return;
      if (requestEpochRef.current !== epoch || activeUserIdRef.current !== targetUserId) return;
      setBlockNotice(outcome.blocked ? "Kullanıcı engellendi." : "Engel kaldırıldı.");
    } catch (error) {
      if (requestEpochRef.current !== epoch || activeUserIdRef.current !== targetUserId) return;
      setBlockNotice(error instanceof ClientApiError ? error.message : "İşlem tamamlanamadı.");
    }
  };
  const toggleFollow = async () => {
    const epoch = requestEpochRef.current;
    const targetUserId = userId;
    setPending(true);
    setFollowNotice(undefined);
    try {
      const result = await apiRequest<{ followed: boolean }>(
        `/api/v1/users/${encodeURIComponent(username)}/follow`,
        { method: followed ? "DELETE" : "PUT", csrf: true },
      );
      if (requestEpochRef.current !== epoch || activeUserIdRef.current !== targetUserId) return;
      setFollowed(result.followed);
      setFollowNotice(result.followed ? "Yazar takip edildi." : "Yazar takibi bırakıldı.");
    } catch (error) {
      if (requestEpochRef.current !== epoch || activeUserIdRef.current !== targetUserId) return;
      setFollowNotice(error instanceof ClientApiError ? error.message : "İşlem tamamlanamadı.");
    } finally {
      if (requestEpochRef.current === epoch && activeUserIdRef.current === targetUserId) {
        setPending(false);
      }
    }
  };
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 border-t pt-6">
      <button
        type="button"
        className={followed ? "button-secondary" : "button-primary"}
        disabled={pending}
        onClick={toggleFollow}
      >
        {pending ? "İşleniyor…" : followed ? "Takibi bırak" : "Yazarı takip et"}
      </button>
      <button
        type="button"
        className="button-secondary"
        disabled={pending || blockPending}
        onClick={toggleBlock}
      >
        {blocked ? "Engeli kaldır" : "Kullanıcıyı engelle"}
      </button>
      {canModerate ? (
        <Link
          href={`/moderasyon/kullanicilar?q=${encodeURIComponent(username)}`}
          className="button-secondary"
        >
          Moderasyonda aç
        </Link>
      ) : null}
      {followNotice ? (
        <p role="status" className="w-full text-sm text-muted">
          {followNotice}
        </p>
      ) : null}
      {blockNotice ? (
        <p role="status" className="w-full text-sm text-muted">
          {blockNotice}
        </p>
      ) : null}
    </div>
  );
}
