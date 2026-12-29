"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { apiRequest, ClientApiError } from "@/lib/http/client";
import { useAppRouter } from "@/lib/navigation/app-navigation";

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function ProfileActions({
  userId,
  username,
  initialBlocked,
  initialFollowed,
  canModerate,
}: {
  userId: string;
  username: string;
  initialBlocked: boolean;
  initialFollowed: boolean;
  canModerate: boolean;
}) {
  const router = useAppRouter();
  const [blocked, setBlocked] = useState(initialBlocked);
  const [followed, setFollowed] = useState(initialFollowed);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string>();
  const activeUserIdRef = useRef(userId);
  const requestEpochRef = useRef(0);
  useIsomorphicLayoutEffect(() => {
    activeUserIdRef.current = userId;
    requestEpochRef.current += 1;
    setPending(false);
    setNotice(undefined);
    return () => {
      requestEpochRef.current += 1;
    };
  }, [userId]);
  useEffect(() => {
    setBlocked(initialBlocked);
  }, [initialBlocked, userId]);
  useEffect(() => {
    setFollowed(initialFollowed);
  }, [initialFollowed, userId]);
  const toggleBlock = async () => {
    const epoch = requestEpochRef.current;
    const targetUserId = userId;
    setPending(true);
    setNotice(undefined);
    try {
      const result = await apiRequest<{ blocked: boolean }>(`/api/v1/me/blocks/${targetUserId}`, {
        method: blocked ? "DELETE" : "PUT",
        csrf: true,
      });
      if (requestEpochRef.current !== epoch || activeUserIdRef.current !== targetUserId) return;
      setBlocked(result.blocked);
      setNotice(result.blocked ? "Kullanıcı engellendi." : "Engel kaldırıldı.");
      router.refresh();
    } catch (error) {
      if (requestEpochRef.current !== epoch || activeUserIdRef.current !== targetUserId) return;
      setNotice(error instanceof ClientApiError ? error.message : "İşlem tamamlanamadı.");
    } finally {
      if (requestEpochRef.current === epoch && activeUserIdRef.current === targetUserId) {
        setPending(false);
      }
    }
  };
  const toggleFollow = async () => {
    const epoch = requestEpochRef.current;
    const targetUserId = userId;
    setPending(true);
    setNotice(undefined);
    try {
      const result = await apiRequest<{ followed: boolean }>(
        `/api/v1/users/${encodeURIComponent(username)}/follow`,
        { method: followed ? "DELETE" : "PUT", csrf: true },
      );
      if (requestEpochRef.current !== epoch || activeUserIdRef.current !== targetUserId) return;
      setFollowed(result.followed);
      setNotice(result.followed ? "Yazar takip edildi." : "Yazar takibi bırakıldı.");
    } catch (error) {
      if (requestEpochRef.current !== epoch || activeUserIdRef.current !== targetUserId) return;
      setNotice(error instanceof ClientApiError ? error.message : "İşlem tamamlanamadı.");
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
      <button type="button" className="button-secondary" disabled={pending} onClick={toggleBlock}>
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
      {notice ? (
        <p role="status" className="w-full text-sm text-muted">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
