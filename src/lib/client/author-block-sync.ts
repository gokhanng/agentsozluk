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
const PG_XID_PATTERN = /^[1-9][0-9]*$/;
const PG_NON_NEGATIVE_INT_PATTERN = /^(?:0|[1-9][0-9]*)$/;

export interface ParsedPgSnapshot {
  xmin: bigint;
  xmax: bigint;
  xip: readonly bigint[];
}

export function parsePgXid(value: string): bigint | null {
  if (!PG_XID_PATTERN.test(value)) return null;
  return BigInt(value);
}

export function parsePgSnapshot(value: string): ParsedPgSnapshot | null {
  const parts = value.split(":");
  if (parts.length !== 3) return null;
  const [xminRaw, xmaxRaw, xipRaw] = parts;
  if (
    !xminRaw ||
    !xmaxRaw ||
    !PG_NON_NEGATIVE_INT_PATTERN.test(xminRaw) ||
    !PG_NON_NEGATIVE_INT_PATTERN.test(xmaxRaw)
  ) {
    return null;
  }
  const xmin = BigInt(xminRaw);
  const xmax = BigInt(xmaxRaw);
  if (xmin > xmax) return null;
  if (xipRaw === "") {
    return { xmin, xmax, xip: [] };
  }
  const xipParts = xipRaw!.split(",");
  const xip: bigint[] = [];
  const seen = new Set<bigint>();
  for (const part of xipParts) {
    if (!PG_NON_NEGATIVE_INT_PATTERN.test(part)) return null;
    const xid = BigInt(part);
    if (xid < xmin || xid >= xmax || seen.has(xid)) return null;
    seen.add(xid);
    xip.push(xid);
  }
  return { xmin, xmax, xip };
}

export function isXidVisibleInSnapshot(xid: bigint, snapshot: ParsedPgSnapshot): boolean {
  if (xid >= snapshot.xmax) return false;
  if (xid < snapshot.xmin) return true;
  return !snapshot.xip.includes(xid);
}

export function isSnapshotStrictlyNewer(
  candidate: ParsedPgSnapshot,
  baseline: ParsedPgSnapshot,
): boolean {
  if (candidate.xmax > baseline.xmax) return true;
  if (candidate.xmax < baseline.xmax) return false;
  return (
    candidate.xip.length < baseline.xip.length &&
    candidate.xip.every((xid) => baseline.xip.includes(xid))
  );
}

export interface AuthorBlockSnapshot {
  blocked: boolean;
  pending: boolean;
  version: number;
  updatedBy: symbol | null;
}

export type ToggleAuthorBlockOutcome =
  | { status: "ignored" }
  | { status: "completed"; blocked: boolean }
  | { status: "superseded"; blocked: boolean };

interface PendingServerSync {
  blocked: boolean;
  snapshot: ParsedPgSnapshot | null;
}

interface AuthorBlockRecord {
  snapshot: AuthorBlockSnapshot;
  inFlight: boolean;
  resyncInFlight: boolean;
  resyncPending: boolean;
  completedWriteSeq: number;
  orphanedWhileInFlight: boolean;
  hasUnverifiedWrite: boolean;
  cleanupScheduled: boolean;
  lastWriteXid: bigint | null;
  lastServerSnapshot: ParsedPgSnapshot | null;
  pendingServerSync: PendingServerSync | null;
  mountedSources: Set<symbol>;
  subscribers: Set<() => void>;
  refreshers: Map<symbol, () => void>;
}

const authorBlockStore = new Map<string, AuthorBlockRecord>();

function getOrCreateRecord(
  authorId: string,
  initialBlocked: boolean,
  initialSyncSnapshot?: string,
): AuthorBlockRecord {
  const existing = authorBlockStore.get(authorId);
  if (existing) return existing;
  const created: AuthorBlockRecord = {
    snapshot: { blocked: initialBlocked, pending: false, version: 0, updatedBy: null },
    inFlight: false,
    resyncInFlight: false,
    resyncPending: false,
    completedWriteSeq: 0,
    orphanedWhileInFlight: false,
    hasUnverifiedWrite: false,
    cleanupScheduled: false,
    lastWriteXid: null,
    lastServerSnapshot: initialSyncSnapshot ? parsePgSnapshot(initialSyncSnapshot) : null,
    pendingServerSync: null,
    mountedSources: new Set(),
    subscribers: new Set(),
    refreshers: new Map(),
  };
  authorBlockStore.set(authorId, created);
  return created;
}

function isVersionedRecord(record: AuthorBlockRecord): boolean {
  return record.lastWriteXid !== null || record.lastServerSnapshot !== null;
}

function isSnapshotCandidateForRecord(
  incoming: ParsedPgSnapshot,
  record: AuthorBlockRecord,
): boolean {
  if (record.lastWriteXid !== null && !isXidVisibleInSnapshot(record.lastWriteXid, incoming)) {
    return false;
  }
  if (
    record.lastServerSnapshot !== null &&
    !isSnapshotStrictlyNewer(incoming, record.lastServerSnapshot)
  ) {
    return false;
  }
  return true;
}

function queuePendingSnapshot(
  record: AuthorBlockRecord,
  blocked: boolean,
  parsedSnapshot: ParsedPgSnapshot,
): void {
  if (
    record.pendingServerSync?.snapshot &&
    !isSnapshotStrictlyNewer(parsedSnapshot, record.pendingServerSync.snapshot)
  ) {
    return;
  }
  record.pendingServerSync = { blocked, snapshot: parsedSnapshot };
}

function emit(record: AuthorBlockRecord, next: AuthorBlockSnapshot): void {
  record.snapshot = next;
  for (const listener of record.subscribers) listener();
}

function cleanupIfIdle(authorId: string, record: AuthorBlockRecord): void {
  if (
    record.subscribers.size > 0 ||
    record.mountedSources.size > 0 ||
    record.inFlight ||
    record.cleanupScheduled
  ) {
    return;
  }
  record.cleanupScheduled = true;
  queueMicrotask(() => {
    record.cleanupScheduled = false;
    if (
      record.subscribers.size === 0 &&
      record.mountedSources.size === 0 &&
      !record.inFlight &&
      authorBlockStore.get(authorId) === record
    ) {
      authorBlockStore.delete(authorId);
    }
  });
}

function triggerAuthorBlockResync(authorId: string, record: AuthorBlockRecord): void {
  if (!record.hasUnverifiedWrite) return;
  if (record.resyncInFlight) {
    record.resyncPending = true;
    return;
  }
  if (record.inFlight) return;
  const resyncCompletedWriteSeq = record.completedWriteSeq;
  record.resyncInFlight = true;
  record.resyncPending = false;
  void apiRequest<{ blocked: boolean; syncSnapshot?: string }>(`/api/v1/me/blocks/${authorId}`, {
    method: "GET",
  })
    .then((result) => {
      if (authorBlockStore.get(authorId) !== record) return;
      const snap = result?.syncSnapshot ? parsePgSnapshot(result.syncSnapshot) : null;
      if (snap === null) return;
      if (record.inFlight || record.completedWriteSeq !== resyncCompletedWriteSeq) {
        syncAuthorBlockFromServer(authorId, result.blocked, result.syncSnapshot, {
          isMount: false,
        });
        return;
      }
      if (record.lastWriteXid !== null && !isXidVisibleInSnapshot(record.lastWriteXid, snap)) {
        return;
      }
      if (
        record.lastServerSnapshot !== null &&
        !isSnapshotStrictlyNewer(snap, record.lastServerSnapshot)
      ) {
        return;
      }
      record.hasUnverifiedWrite = false;
      record.resyncPending = false;
      record.lastServerSnapshot = snap;
      const deferred = record.pendingServerSync;
      record.pendingServerSync = null;
      let finalBlocked = result.blocked;
      if (
        deferred?.snapshot &&
        isSnapshotStrictlyNewer(deferred.snapshot, record.lastServerSnapshot) &&
        (record.lastWriteXid === null ||
          isXidVisibleInSnapshot(record.lastWriteXid, deferred.snapshot))
      ) {
        record.lastServerSnapshot = deferred.snapshot;
        finalBlocked = deferred.blocked;
      }
      if (record.snapshot.blocked !== finalBlocked) {
        emit(record, {
          blocked: finalBlocked,
          pending: false,
          version: record.snapshot.version + 1,
          updatedBy: null,
        });
      }
    })
    .catch(() => {})
    .finally(() => {
      record.resyncInFlight = false;
      if (record.inFlight) {
        record.resyncPending = false;
        return;
      }
      if (
        record.resyncPending &&
        authorBlockStore.get(authorId) === record &&
        record.hasUnverifiedWrite
      ) {
        record.resyncPending = false;
        triggerAuthorBlockResync(authorId, record);
      }
    });
}

export function syncAuthorBlockFromServer(
  authorId: string,
  blocked: boolean,
  syncSnapshot?: string,
  options?: { isMount?: boolean; fromOrphanedRemount?: boolean },
): void {
  const record = authorBlockStore.get(authorId);
  if (!record) return;
  const parsedSnapshot = syncSnapshot ? parsePgSnapshot(syncSnapshot) : null;
  if (parsedSnapshot !== null) {
    if (!isSnapshotCandidateForRecord(parsedSnapshot, record)) return;
    if (record.inFlight) {
      queuePendingSnapshot(record, blocked, parsedSnapshot);
      return;
    }
    if (record.hasUnverifiedWrite) {
      queuePendingSnapshot(record, blocked, parsedSnapshot);
      triggerAuthorBlockResync(authorId, record);
      return;
    }
    record.lastServerSnapshot = parsedSnapshot;
    if (record.snapshot.blocked === blocked) return;
    emit(record, {
      blocked,
      pending: false,
      version: record.snapshot.version + 1,
      updatedBy: null,
    });
    return;
  }
  if (isVersionedRecord(record)) {
    return;
  }
  if (options?.isMount) {
    if (record.inFlight && options.fromOrphanedRemount) {
      if (!record.pendingServerSync?.snapshot) {
        record.pendingServerSync = { blocked, snapshot: null };
      }
    }
    return;
  }
  if (record.inFlight) {
    if (!record.pendingServerSync?.snapshot) {
      record.pendingServerSync = { blocked, snapshot: null };
    }
    return;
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
}): Promise<ToggleAuthorBlockOutcome> {
  const record = getOrCreateRecord(authorId, currentBlocked);
  if (record.inFlight) return { status: "ignored" };
  const method = record.snapshot.blocked ? "DELETE" : "PUT";
  record.inFlight = true;
  emit(record, { ...record.snapshot, pending: true });
  try {
    const result = await apiRequest<{ blocked: boolean; syncVersion?: string }>(
      `/api/v1/me/blocks/${authorId}`,
      {
        method,
        csrf: true,
      },
    );
    record.inFlight = false;
    record.orphanedWhileInFlight = false;
    record.completedWriteSeq += 1;
    const writeXid = result.syncVersion ? parsePgXid(result.syncVersion) : null;
    if (writeXid !== null) {
      record.hasUnverifiedWrite = false;
      record.resyncPending = false;
      if (record.lastWriteXid === null || writeXid > record.lastWriteXid) {
        record.lastWriteXid = writeXid;
      }
      const deferred = record.pendingServerSync;
      record.pendingServerSync = null;
      if (
        deferred?.snapshot &&
        isXidVisibleInSnapshot(writeXid, deferred.snapshot) &&
        (record.lastServerSnapshot === null ||
          isSnapshotStrictlyNewer(deferred.snapshot, record.lastServerSnapshot))
      ) {
        record.lastServerSnapshot = deferred.snapshot;
        if (deferred.blocked !== result.blocked) {
          emit(record, {
            blocked: deferred.blocked,
            pending: false,
            version: record.snapshot.version + 1,
            updatedBy: null,
          });
          const refresh = record.refreshers.get(source) ?? record.refreshers.values().next().value;
          refresh?.();
          return { status: "superseded", blocked: deferred.blocked };
        }
        emit(record, {
          blocked: deferred.blocked,
          pending: false,
          version: record.snapshot.version + 1,
          updatedBy: source,
        });
        const refresh = record.refreshers.get(source) ?? record.refreshers.values().next().value;
        refresh?.();
        return { status: "completed", blocked: deferred.blocked };
      }
      emit(record, {
        blocked: result.blocked,
        pending: false,
        version: record.snapshot.version + 1,
        updatedBy: source,
      });
      const refresh = record.refreshers.get(source) ?? record.refreshers.values().next().value;
      refresh?.();
      return { status: "completed", blocked: result.blocked };
    }
    record.hasUnverifiedWrite = true;
    if (!record.pendingServerSync?.snapshot) {
      record.pendingServerSync = null;
    }
    emit(record, {
      blocked: result.blocked,
      pending: false,
      version: record.snapshot.version + 1,
      updatedBy: source,
    });
    const refresh = record.refreshers.get(source) ?? record.refreshers.values().next().value;
    refresh?.();
    if (
      isVersionedRecord(record) ||
      result.syncVersion !== undefined ||
      record.pendingServerSync?.snapshot != null
    ) {
      triggerAuthorBlockResync(authorId, record);
    }
    return { status: "completed", blocked: result.blocked };
  } catch (error) {
    record.inFlight = false;
    record.orphanedWhileInFlight = false;
    if (record.hasUnverifiedWrite) {
      emit(record, { ...record.snapshot, pending: false });
      triggerAuthorBlockResync(authorId, record);
      throw error;
    }
    const deferred = record.pendingServerSync;
    record.pendingServerSync = null;
    if (
      deferred !== null &&
      (deferred.snapshot === null || isSnapshotCandidateForRecord(deferred.snapshot, record))
    ) {
      if (deferred.snapshot !== null) {
        record.lastServerSnapshot = deferred.snapshot;
      }
      if (deferred.blocked !== record.snapshot.blocked) {
        emit(record, {
          blocked: deferred.blocked,
          pending: false,
          version: record.snapshot.version + 1,
          updatedBy: source,
        });
      } else {
        emit(record, { ...record.snapshot, pending: false });
      }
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
  options?: { syncSnapshot?: string; onExternalChange?: () => void; onRefresh?: () => void },
): { blocked: boolean; pending: boolean; source: symbol } {
  const syncSnapshot = options?.syncSnapshot;
  const hasOnRefresh = options?.onRefresh !== undefined;
  const [source] = useState(() => Symbol("author-block-source"));
  const initialBlockedRef = useRef(initialBlocked);
  const initialSyncSnapshotRef = useRef(syncSnapshot);
  const onExternalChangeRef = useRef(options?.onExternalChange);
  const onRefreshRef = useRef(options?.onRefresh);
  const lastSeenVersionRef = useRef<number | null>(null);
  const lastAuthorIdRef = useRef(authorId);
  const prevAuthorIdRef = useRef(authorId);
  const prevInitialBlockedRef = useRef(initialBlocked);
  const prevSyncSnapshotRef = useRef(syncSnapshot);

  useIsomorphicLayoutEffect(() => {
    initialBlockedRef.current = initialBlocked;
    initialSyncSnapshotRef.current = syncSnapshot;
    onExternalChangeRef.current = options?.onExternalChange;
    onRefreshRef.current = options?.onRefresh;
  });

  useIsomorphicLayoutEffect(() => {
    const existed = authorBlockStore.has(authorId);
    const record = getOrCreateRecord(
      authorId,
      initialBlockedRef.current,
      initialSyncSnapshotRef.current,
    );
    const wasOrphaned = record.orphanedWhileInFlight;
    record.orphanedWhileInFlight = false;
    record.mountedSources.add(source);
    if (onRefreshRef.current) {
      record.refreshers.set(source, () => onRefreshRef.current?.());
    }
    if (existed) {
      syncAuthorBlockFromServer(
        authorId,
        initialBlockedRef.current,
        initialSyncSnapshotRef.current,
        { isMount: true, fromOrphanedRemount: wasOrphaned },
      );
    }
    return () => {
      record.mountedSources.delete(source);
      record.refreshers.delete(source);
      if (record.mountedSources.size === 0 && record.inFlight) {
        record.orphanedWhileInFlight = true;
      }
      cleanupIfIdle(authorId, record);
    };
  }, [authorId, source]);

  const subscribe = useCallback(
    (listener: () => void) => {
      const record = getOrCreateRecord(
        authorId,
        initialBlockedRef.current,
        initialSyncSnapshotRef.current,
      );
      record.subscribers.add(listener);
      return () => {
        record.subscribers.delete(listener);
        if (record.subscribers.size === 0 && record.mountedSources.size === 0 && record.inFlight) {
          record.orphanedWhileInFlight = true;
        }
        cleanupIfIdle(authorId, record);
      };
    },
    [authorId],
  );
  const getSnapshot = useCallback(
    () => authorBlockStore.get(authorId)?.snapshot ?? null,
    [authorId],
  );

  const snapshot = useSyncExternalStore(subscribe, getSnapshot, () => null);

  useIsomorphicLayoutEffect(() => {
    const record = authorBlockStore.get(authorId);
    if (!record) return;
    if (hasOnRefresh) {
      record.refreshers.set(source, () => onRefreshRef.current?.());
    } else {
      record.refreshers.delete(source);
    }
  }, [authorId, source, hasOnRefresh]);

  useIsomorphicLayoutEffect(() => {
    if (prevAuthorIdRef.current !== authorId) {
      prevAuthorIdRef.current = authorId;
      prevInitialBlockedRef.current = initialBlocked;
      prevSyncSnapshotRef.current = syncSnapshot;
      return;
    }
    if (
      prevInitialBlockedRef.current !== initialBlocked ||
      prevSyncSnapshotRef.current !== syncSnapshot
    ) {
      prevInitialBlockedRef.current = initialBlocked;
      prevSyncSnapshotRef.current = syncSnapshot;
      syncAuthorBlockFromServer(authorId, initialBlocked, syncSnapshot, { isMount: false });
    }
  }, [authorId, initialBlocked, syncSnapshot]);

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
