/**
 * Offline collect queue for mobile per 9.5.
 * Backed by SecureStore under pending_visits_v1. Stores full
 * PostVisitInput payloads including client_uuid, is_mock and speed_mps
 * so replay re-sends the identical payload with its original client_uuid.
 * All helpers tolerate missing or corrupt storage without throwing.
 * Network-level failure is anything that is not VisitApiError.
 * Replay uses postVisit with original client_uuid.
 */

import type { PostVisitInput } from "./api";
import type * as SecureStore from "expo-secure-store";

export const PENDING_VISITS_KEY = "pending_visits_v1";

type SecureStoreLike = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

const memoryFallback = new Map<string, string>();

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
export async function loadPendingVisits(): Promise<PostVisitInput[]> {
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

/** Persist the queue, ignoring storage failures without throwing. */
export async function savePendingVisits(items: PostVisitInput[]): Promise<void> {
  try {
    const store = await getSecureStore();
    try {
      await store.setItemAsync(PENDING_VISITS_KEY, JSON.stringify(items));
    } catch {
      // ignore quota or unavailable storage
    }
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
    const current = await loadPendingVisits();
    const idx = current.findIndex((v) => v.client_uuid === item.client_uuid);
    let next: PostVisitInput[];
    if (idx >= 0) {
      next = [...current];
      next[idx] = item;
    } else {
      next = [...current, item];
    }
    await savePendingVisits(next);
    return next;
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
    const current = await loadPendingVisits();
    const next = current.filter((v) => v.client_uuid !== uuid);
    if (next.length !== current.length) {
      await savePendingVisits(next);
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
 * True for VisitApiError with non-retryable 4xx that should drop the entry.
 * 429 and 5xx are retryable and return false. Anything that is not
 * VisitApiError (network-level failure with no status) returns false.
 */
export function isNonRetryableVisitError(error: unknown): boolean {
  const status = getVisitErrorStatus(error);
  if (status == null) return false;
  if (status === 429) return false;
  if (status >= 500) return false;
  if (status >= 400 && status < 500) return true;
  return false;
}

/**
 * True for VisitApiError with 429 or 5xx plus any network-level failure
 * (anything that is not VisitApiError). Used to keep the queued entry.
 */
export function isRetryableVisitError(error: unknown): boolean {
  const status = getVisitErrorStatus(error);
  if (status == null) return true;
  if (status === 429) return true;
  if (status >= 500) return true;
  return false;
}

export type ReplayPostFn = (input: PostVisitInput) => Promise<unknown>;

/**
 * Replay the queue once per queued item with its original client_uuid.
 * Removes entries on success or on non-retryable 4xx, keeps entries on
 * 429, 5xx or network failure. Returns the remaining queue.
 * Uses postVisit when no explicit postFn is given.
 */
export async function replayPendingVisits(
  postFn?: ReplayPostFn,
): Promise<PostVisitInput[]> {
  let fn = postFn;
  if (!fn) {
    try {
      const apiMod = (await import("./api")) as unknown as {
        postVisit: ReplayPostFn;
      };
      if (apiMod && typeof apiMod.postVisit === "function") {
        fn = apiMod.postVisit;
      } else {
        return await loadPendingVisits();
      }
    } catch {
      return await loadPendingVisits();
    }
  }
  const active = fn as ReplayPostFn;
  let queued: PostVisitInput[] = [];
  try {
    queued = await loadPendingVisits();
  } catch {
    return [];
  }
  for (const item of queued) {
    try {
      await active(item);
      await removePendingVisit(item.client_uuid);
    } catch (error) {
      const status = getVisitErrorStatus(error);
      if (status == null) {
        // Network-level failure keeps the entry for later.
        continue;
      }
      if (status === 429) {
        continue;
      }
      if (status >= 500) {
        continue;
      }
      if (status >= 400 && status < 500) {
        try {
          await removePendingVisit(item.client_uuid);
        } catch {
          // ignore
        }
        continue;
      }
      continue;
    }
  }
  try {
    return await loadPendingVisits();
  } catch {
    return [];
  }
}
