import { postVisit, type PostVisitInput, type VisitSuccess } from "./api";

/**
 * Offline collect queue for web per §9.5.
 *
 * Backed by localStorage under pending_visits_v1. Stores full
 * PostVisitInput payloads including client_uuid, captured timestamp, is_mock
 * and speed_mps so replay re-sends the original visit later with offline: true.
 * All helpers tolerate missing or corrupt storage without throwing.
 */

export const PENDING_VISITS_KEY = "pending_visits_v1";

export type PendingSyncResult = {
  synced: VisitSuccess[];
  dropped: PostVisitInput[];
  remaining: PostVisitInput[];
};

type SyncedVisitsListener = (visits: VisitSuccess[]) => void;
type PendingChangedListener = () => void;

const syncedListeners = new Set<SyncedVisitsListener>();
const changedListeners = new Set<PendingChangedListener>();
let syncPromise: Promise<PendingSyncResult> | null = null;

function emitSynced(visits: VisitSuccess[]): void {
  for (const listener of Array.from(syncedListeners)) {
    try {
      listener([...visits]);
    } catch {
      // listener errors must not break queue sync
    }
  }
}

function emitChanged(): void {
  for (const listener of Array.from(changedListeners)) {
    try {
      listener();
    } catch {
      // listener errors must not break queue persistence
    }
  }
}

/** Subscribe to successfully synced queued visits. Returns unsubscribe. */
export function subscribeSyncedVisits(listener: SyncedVisitsListener): () => void {
  syncedListeners.add(listener);
  return () => {
    syncedListeners.delete(listener);
  };
}

/** Subscribe to enqueue/save changes so the sync hook can retry promptly. */
export function subscribePendingVisitsChanged(
  listener: PendingChangedListener,
): () => void {
  changedListeners.add(listener);
  return () => {
    changedListeners.delete(listener);
  };
}

function getStorage(): Storage | null {
  try {
    const g = globalThis as unknown as { localStorage?: Storage | undefined };
    if (!g.localStorage) return null;
    return g.localStorage;
  } catch {
    return null;
  }
}

function isValidPendingVisit(value: unknown): value is PostVisitInput {
  if (typeof value !== "object" || value === null) return false;
  const o = value as Record<string, unknown>;
  if (typeof o.poi_id !== "number" || Number.isNaN(o.poi_id)) return false;
  if (typeof o.lat !== "number" || Number.isNaN(o.lat)) return false;
  if (typeof o.lon !== "number" || Number.isNaN(o.lon)) return false;
  if (typeof o.accuracy !== "number" || Number.isNaN(o.accuracy)) return false;
  if (typeof o.timestamp !== "string" || o.timestamp.length === 0) return false;
  if (typeof o.client_uuid !== "string" || o.client_uuid.length === 0) return false;
  return true;
}

/** Load queued visits, returning [] on missing or corrupt storage. */
export function loadPendingVisits(): PostVisitInput[] {
  try {
    const storage = getStorage();
    if (!storage) return [];
    let raw: string | null = null;
    try {
      raw = storage.getItem(PENDING_VISITS_KEY);
    } catch {
      return [];
    }
    if (!raw) return [];
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
    if (!Array.isArray(parsed)) return [];
    return (parsed as unknown[]).filter(isValidPendingVisit);
  } catch {
    return [];
  }
}

function writePendingVisits(items: PostVisitInput[]): boolean {
  try {
    const storage = getStorage();
    if (!storage) return false;
    try {
      storage.setItem(PENDING_VISITS_KEY, JSON.stringify(items));
      return true;
    } catch {
      // ignore quota or unavailable storage
      return false;
    }
  } catch {
    return false;
  }
}

/** Persist the queue, ignoring storage failures without throwing. */
export function savePendingVisits(items: PostVisitInput[]): void {
  if (writePendingVisits(items)) emitChanged();
}

/**
 * Enqueue the exact payload that was attempted. Dedupes by client_uuid
 * so retries stay idempotent. Returns the new queue.
 */
export function enqueuePendingVisit(item: PostVisitInput): PostVisitInput[] {
  try {
    const current = loadPendingVisits();
    const idx = current.findIndex((v) => v.client_uuid === item.client_uuid);
    let next: PostVisitInput[];
    if (idx >= 0) {
      next = [...current];
      next[idx] = item;
    } else {
      next = [...current, item];
    }
    if (writePendingVisits(next)) emitChanged();
    return next;
  } catch {
    return [];
  }
}

/**
 * Remove a queued entry by client_uuid. Accepts either the uuid string
 * or an object carrying client_uuid for convenience. Returns the new queue.
 */
export function removePendingVisit(
  clientUuidOrEntry: string | { client_uuid: string },
): PostVisitInput[] {
  try {
    const uuid =
      typeof clientUuidOrEntry === "string"
        ? clientUuidOrEntry
        : clientUuidOrEntry?.client_uuid;
    if (typeof uuid !== "string" || uuid.length === 0) {
      return loadPendingVisits();
    }
    const current = loadPendingVisits();
    const next = current.filter((v) => v.client_uuid !== uuid);
    if (next.length !== current.length) {
      writePendingVisits(next);
    }
    return next;
  } catch {
    return [];
  }
}

function getVisitErrorStatus(error: unknown): number | null {
  try {
    const e = error as { status?: unknown };
    if (e && typeof e.status === "number" && Number.isFinite(e.status)) {
      return e.status;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * True for non-retryable 4xx errors that should drop the entry.
 * 401/403/408/429, 5xx and network failures stay queued for retry.
 */
export function isNonRetryableVisitError(error: unknown): boolean {
  const status = getVisitErrorStatus(error);
  if (status == null) return false;
  if ([401, 403, 408, 429].includes(status)) return false;
  if (status >= 500) return false;
  if (status >= 400 && status < 500) return true;
  return false;
}

/**
 * True for 401/403/408/429, 5xx and any network-level failure.
 */
export function isRetryableVisitError(error: unknown): boolean {
  const status = getVisitErrorStatus(error);
  if (status == null) return true;
  if ([401, 403, 408, 429].includes(status)) return true;
  if (status >= 500) return true;
  return false;
}

export type ReplayPostFn = (input: PostVisitInput) => Promise<unknown>;

/**
 * Replay queued items once with their original client_uuid and timestamp plus
 * offline: true. Removes entries on success or non-retryable 4xx; keeps 401,
 * 403, 408, 429, 5xx and network failures. Returns synced/dropped/remaining.
 */
export async function syncPendingVisits(
  postFn: ReplayPostFn = postVisit,
): Promise<PendingSyncResult> {
  if (syncPromise) return syncPromise;
  const run = (async (): Promise<PendingSyncResult> => {
    const queued = loadPendingVisits();
    const synced: VisitSuccess[] = [];
    const dropped: PostVisitInput[] = [];
    for (const item of queued) {
      try {
        const result = await postFn({ ...item, offline: true });
        removePendingVisit(item.client_uuid);
        if (result && typeof result === "object" && "poi_id" in result) {
          synced.push(result as VisitSuccess);
        }
      } catch (error) {
        if (isNonRetryableVisitError(error)) {
          removePendingVisit(item.client_uuid);
          dropped.push(item);
        }
      }
    }
    const remaining = loadPendingVisits();
    if (synced.length > 0) emitSynced(synced);
    return { synced, dropped, remaining };
  })();
  syncPromise = run;
  try {
    return await run;
  } finally {
    if (syncPromise === run) syncPromise = null;
  }
}

/** Backward-compatible replay helper returning the remaining queue. */
export async function replayPendingVisits(
  postFn: ReplayPostFn = postVisit,
): Promise<PostVisitInput[]> {
  const result = await syncPendingVisits(postFn);
  return result.remaining;
}
