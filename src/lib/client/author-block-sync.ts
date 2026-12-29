"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { apiRequest } from "@/lib/http/client";

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export interface AuthorBlockSnapshot {
  blocked: boolean;
  pending: boolean;
  version: number;
  updatedBy: symbol | null;
}

interface AuthorBlockRecord {
  snapshot: AuthorBlockSnapshot;
  inFlight: boolean;
  pendingServerSync: boolean | null;
  pendingRefreshStates: boolean[];
  subscribers: Set<() => void>;
  refreshers: Map<symbol, () => void>;
}

const authorBlockStore = new Map<string, AuthorBlockRecord>();

function getOrCreateRecord(authorId: string, initialBlocked: boolean): AuthorBlockRecord {
  const existing = authorBlockStore.get(authorId);
  if (existing) return existing;
  const created: AuthorBlockRecord = {
    snapshot: { blocked: initialBlocked, pending: false, version: 0, updatedBy: null },
    inFlight: false,
    pendingServerSync: null,
    pendingRefreshStates: [],
    subscribers: new Set(),
    refreshers: new Map(),
  };
  authorBlockStore.set(authorId, created);
  return created;
}

function emit(record: AuthorBlockRecord, next: AuthorBlockSnapshot): void {
  record.snapshot = next;
  for (const listener of record.subscribers) listener();
}

function cleanupIfIdle(authorId: string, record: AuthorBlockRecord): void {
  if (record.subscribers.size === 0 && !record.inFlight) {
    if (authorBlockStore.get(authorId) === record) {
      authorBlockStore.delete(authorId);
    }
  }
}

export function syncAuthorBlockFromServer(authorId: string, blocked: boolean): void {
  const record = authorBlockStore.get(authorId);
  if (!record) return;
  if (record.inFlight) {
    record.pendingServerSync = blocked;
    return;
  }
  if (record.pendingRefreshStates.length > 0) {
    const latest = record.pendingRefreshStates[record.pendingRefreshStates.length - 1];
    if (blocked === latest) {
      record.pendingRefreshStates = [];
    } else if (record.pendingRefreshStates.includes(blocked)) {
      return;
    }
  }
  if (record.snapshot.blocked === blocked) return;
  emit(record, {
    blocked,
    pending: false,
    version: record.snapshot.version + 1,
    updatedBy: null,
  });
}

export async function toggleAuthorBlockShared({
  authorId,
  currentBlocked,
  source,
}: {
  authorId: string;
  currentBlocked: boolean;
  source: symbol;
}): Promise<{ status: "ignored" } | { status: "completed"; blocked: boolean }> {
  const record = getOrCreateRecord(authorId, currentBlocked);
  if (record.inFlight) return { status: "ignored" };
  const method = record.snapshot.blocked ? "DELETE" : "PUT";
  record.inFlight = true;
  emit(record, { ...record.snapshot, pending: true });
  try {
    const result = await apiRequest<{ blocked: boolean }>(`/api/v1/me/blocks/${authorId}`, {
      method,
      csrf: true,
    });
    record.inFlight = false;
    record.pendingServerSync = null;
    record.pendingRefreshStates = [
      ...record.pendingRefreshStates.filter((value) => value !== result.blocked),
      result.blocked,
    ];
    emit(record, {
      blocked: result.blocked,
      pending: false,
      version: record.snapshot.version + 1,
      updatedBy: source,
    });
    const refresh = record.refreshers.get(source) ?? record.refreshers.values().next().value;
    refresh?.();
    return { status: "completed", blocked: result.blocked };
  } catch (error) {
    record.inFlight = false;
    const deferred = record.pendingServerSync;
    record.pendingServerSync = null;
    if (deferred !== null && deferred !== record.snapshot.blocked) {
      record.pendingRefreshStates = [];
      emit(record, {
        blocked: deferred,
        pending: false,
        version: record.snapshot.version + 1,
        updatedBy: source,
      });
    } else {
      emit(record, { ...record.snapshot, pending: false });
    }
    throw error;
  } finally {
    cleanupIfIdle(authorId, record);
  }
}

export function useAuthorBlockState(
  authorId: string,
  initialBlocked: boolean,
  options?: { onExternalChange?: () => void; onRefresh?: () => void },
): { blocked: boolean; pending: boolean; source: symbol } {
  const [source] = useState(() => Symbol("author-block-source"));
  const initialBlockedRef = useRef(initialBlocked);
  const onExternalChangeRef = useRef(options?.onExternalChange);
  const onRefreshRef = useRef(options?.onRefresh);
  const lastSeenVersionRef = useRef<number | null>(null);
  const lastAuthorIdRef = useRef(authorId);
  const prevAuthorIdRef = useRef(authorId);
  const prevInitialBlockedRef = useRef(initialBlocked);

  useIsomorphicLayoutEffect(() => {
    initialBlockedRef.current = initialBlocked;
    onExternalChangeRef.current = options?.onExternalChange;
    onRefreshRef.current = options?.onRefresh;
  });

  const subscribe = useCallback(
    (listener: () => void) => {
      const record = getOrCreateRecord(authorId, initialBlockedRef.current);
      record.subscribers.add(listener);
      if (onRefreshRef.current) {
        record.refreshers.set(source, () => onRefreshRef.current?.());
      }
      return () => {
        record.subscribers.delete(listener);
        record.refreshers.delete(source);
        cleanupIfIdle(authorId, record);
      };
    },
    [authorId, source],
  );
  const getSnapshot = useCallback(
    () => authorBlockStore.get(authorId)?.snapshot ?? null,
    [authorId],
  );

  const snapshot = useSyncExternalStore(subscribe, getSnapshot, () => null);

  useIsomorphicLayoutEffect(() => {
    if (prevAuthorIdRef.current !== authorId) {
      prevAuthorIdRef.current = authorId;
      prevInitialBlockedRef.current = initialBlocked;
      return;
    }
    if (prevInitialBlockedRef.current !== initialBlocked) {
      prevInitialBlockedRef.current = initialBlocked;
      syncAuthorBlockFromServer(authorId, initialBlocked);
    }
  }, [authorId, initialBlocked]);

  useIsomorphicLayoutEffect(() => {
    const currentVersion = snapshot?.version ?? 0;
    if (lastAuthorIdRef.current !== authorId) {
      lastAuthorIdRef.current = authorId;
      lastSeenVersionRef.current = currentVersion;
      return;
    }
    if (lastSeenVersionRef.current === null) {
      lastSeenVersionRef.current = currentVersion;
      return;
    }
    if (snapshot && currentVersion !== lastSeenVersionRef.current) {
      lastSeenVersionRef.current = currentVersion;
      if (snapshot.updatedBy !== source) {
        onExternalChangeRef.current?.();
      }
    }
  }, [authorId, snapshot, source]);

  return {
    blocked: snapshot?.blocked ?? initialBlocked,
    pending: snapshot?.pending ?? false,
    source,
  };
}
