/**
 * Offline collect queue for mobile per 9.5.
 * Backed by SecureStore under pending_visits_v1 (Android Keystore-backed
 * encrypted storage). Stores full PostVisitInput payloads including
 * client_uuid, captured timestamp, is_mock and speed_mps so replay re-sends
 * the original visit later with offline: true.
 * All helpers tolerate missing or corrupt storage without throwing.
 * Replay uses postVisit with original client_uuid and offline flag.
 */

import type { PostVisitInput, VisitSuccess } from "./api";
import type * as SecureStore from "expo-secure-store";

export const PENDING_VISITS_KEY = "pending_visits_v1";

type SecureStoreLike = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

export type PendingSyncResult = {
  synced: VisitSuccess[];
  dropped: PostVisitInput[];
  remaining: PostVisitInput[];
};

type SyncedVisitsListener = (visits: VisitSuccess[]) => void;
type PendingChangedListener = () => void;

const syncedListeners = new Set<SyncedVisitsListener>();
const changedListeners = new Set<PendingChangedListener>();
const memoryFallback = new Map<string, string>();
let mutationChain: Promise<void> = Promise.resolve();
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

function getMemoryStore(): SecureStoreLike {
  return {
    async getItemAsync(key: string): Promise<string | null> {
      try {
        return memoryFallback.has(key) ? (memoryFallback.get(key) as string) : null;
      } catch {
        return null;
      }
    },
    async setItemAsync(key: string, value: string): Promise<void> {
      try {
        memoryFallback.set(key, value);
      } catch {
        // ignore persist failure
      }
    },
    async deleteItemAsync(key: string): Promise<void> {
      try {
        memoryFallback.delete(key);
      } catch {
        // ignore clear failure
      }
    },
  };
}

function getTestMockStore(): SecureStoreLike | null {
  try {
    const g = globalThis as unknown as {
      expoSecureStoreMock?: SecureStoreLike | null;
      __expoSecureStoreMock?: SecureStoreLike | null;
    };
    if (g.expoSecureStoreMock && typeof g.expoSecureStoreMock.getItemAsync === "function") {
      return g.expoSecureStoreMock;
    }
    if (
      g.__expoSecureStoreMock &&
      typeof g.__expoSecureStoreMock.getItemAsync === "function"
    ) {
      return g.__expoSecureStoreMock;
    }
  } catch {
    return null;
  }
  return null;
}

async function getSecureStore(): Promise<SecureStoreLike> {
  const mock = getTestMockStore();
  if (mock) return mock;
  try {
    const mod = (await import("expo-secure-store")) as unknown as SecureStoreLike &
      typeof SecureStore;
    if (
      mod &&
      typeof (mod as SecureStoreLike).getItemAsync === "function" &&
      typeof (mod as SecureStoreLike).setItemAsync === "function"
    ) {
      return mod as SecureStoreLike;
    }
  } catch {
    // fall through to memory fallback for node tests and missing runtime
  }
  return getMemoryStore();
}

function withMutationLock<T>(task: () => Promise<T>): Promise<T> {
  const run = mutationChain.then(task, task);
  mutationChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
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

async function readPendingVisits(): Promise<PostVisitInput[]> {
  try {
    const store = await getSecureStore();
    let raw: string | null = null;
    try {
      raw = await store.getItemAsync(PENDING_VISITS_KEY);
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

async function writePendingVisits(items: PostVisitInput[]): Promise<boolean> {
  try {
    const store = await getSecureStore();
    try {
      await store.setItemAsync(PENDING_VISITS_KEY, JSON.stringify(items));
      return true;
    } catch {
      // ignore quota or unavailable storage
      return false;
    }
  } catch {
    return false;
  }
}

/** Load queued visits, returning [] on missing or corrupt storage. */
export async function loadPendingVisits(): Promise<PostVisitInput[]> {
  try {
    await mutationChain.catch(() => undefined);
  } catch {
    // ignore
  }
  return readPendingVisits();
}

/** Persist the queue, ignoring storage failures without throwing. */
export async function savePendingVisits(items: PostVisitInput[]): Promise<void> {
  try {
    await withMutationLock(async () => {
      const saved = await writePendingVisits(items);
      if (saved) emitChanged();
    });
  } catch {
    // never throw from queue persistence
  }
}

/**
 * Enqueue the exact payload that was attempted. Dedupes by client_uuid
 * so retries stay idempotent. Returns the new queue.
 */
export async function enqueuePendingVisit(item: PostVisitInput): Promise<PostVisitInput[]> {
  try {
    return await withMutationLock(async () => {
      const current = await readPendingVisits();
      const idx = current.findIndex((v) => v.client_uuid === item.client_uuid);
      let next: PostVisitInput[];
      if (idx >= 0) {
        next = [...current];
        next[idx] = item;
      } else {
        next = [...current, item];
      }
      const saved = await writePendingVisits(next);
      if (saved) emitChanged();
      return next;
    });
  } catch {
    return [];
  }
}

/**
 * Remove a queued entry by client_uuid. Accepts either the uuid string
 * or an object carrying client_uuid for convenience. Returns the new queue.
 */
export async function removePendingVisit(
  clientUuidOrEntry: string | { client_uuid: string },
): Promise<PostVisitInput[]> {
  try {
    const uuid =
      typeof clientUuidOrEntry === "string"
        ? clientUuidOrEntry
        : clientUuidOrEntry?.client_uuid;
    if (typeof uuid !== "string" || uuid.length === 0) {
      return await loadPendingVisits();
    }
    return await withMutationLock(async () => {
      const current = await readPendingVisits();
      const next = current.filter((v) => v.client_uuid !== uuid);
      if (next.length !== current.length) {
        await writePendingVisits(next);
      }
      return next;
    });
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
 * Used to keep the queued entry for later retry.
 */
export function isRetryableVisitError(error: unknown): boolean {
  const status = getVisitErrorStatus(error);
  if (status == null) return true;
  if ([401, 403, 408, 429].includes(status)) return true;
  if (status >= 500) return true;
  return false;
}

export type ReplayPostFn = (input: PostVisitInput) => Promise<unknown>;

async function resolvePostFn(postFn?: ReplayPostFn): Promise<ReplayPostFn | null> {
  if (postFn) return postFn;
  try {
    const apiMod = (await import("./api")) as unknown as {
      postVisit: ReplayPostFn;
    };
    if (apiMod && typeof apiMod.postVisit === "function") {
      return apiMod.postVisit;
    }
  } catch {
    // fall through
  }
  return null;
}

/**
 * Replay queued items once with their original client_uuid and timestamp plus
 * offline: true. Removes entries on success or non-retryable 4xx; keeps 401,
 * 403, 408, 429, 5xx and network failures. Returns synced/dropped/remaining.
 */
export async function syncPendingVisits(
  postFn?: ReplayPostFn,
): Promise<PendingSyncResult> {
  if (syncPromise) return syncPromise;
  const run = (async (): Promise<PendingSyncResult> => {
    const active = await resolvePostFn(postFn);
    if (!active) {
      return { synced: [], dropped: [], remaining: await loadPendingVisits() };
    }
    const queued = await loadPendingVisits();
    const synced: VisitSuccess[] = [];
    const dropped: PostVisitInput[] = [];
    for (const item of queued) {
      try {
        const result = await active({ ...item, offline: true });
        await removePendingVisit(item.client_uuid);
        if (result && typeof result === "object" && "poi_id" in result) {
          synced.push(result as VisitSuccess);
        }
      } catch (error) {
        if (isNonRetryableVisitError(error)) {
          await removePendingVisit(item.client_uuid);
          dropped.push(item);
        }
      }
    }
    const remaining = await loadPendingVisits();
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

/**
 * Backward-compatible replay helper returning the remaining queue.
 */
export async function replayPendingVisits(
  postFn?: ReplayPostFn,
): Promise<PostVisitInput[]> {
  const result = await syncPendingVisits(postFn);
  return result.remaining;
}
