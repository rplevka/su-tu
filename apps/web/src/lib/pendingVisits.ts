import { VisitApiError, postVisit, type PostVisitInput } from "./api";

/**
 * Offline collect queue for web per §9.5.
 *
 * Backed by localStorage under pending_visits_v1. Stores full
 * PostVisitInput payloads including client_uuid, is_mock and speed_mps
 * so replay re-sends the identical payload with its original client_uuid.
 * All helpers tolerate missing or corrupt storage without throwing.
 */

export const PENDING_VISITS_KEY = "pending_visits_v1";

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

/** Persist the queue, ignoring storage failures without throwing. */
export function savePendingVisits(items: PostVisitInput[]): void {
  try {
    const storage = getStorage();
    if (!storage) return;
    try {
      storage.setItem(PENDING_VISITS_KEY, JSON.stringify(items));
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
    savePendingVisits(next);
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
      savePendingVisits(next);
    }
    return next;
  } catch {
    return [];
  }
}

/** True for non-retryable 4xx that should drop the queued entry. */
export function isNonRetryableVisitError(error: unknown): boolean {
  if (error instanceof VisitApiError) {
    if (error.status === 429) return false;
    if (error.status >= 500) return false;
    if (error.status >= 400 && error.status < 500) return true;
    return false;
  }
  return false;
}

/** True for errors that should keep the queued entry for later. */
export function isRetryableVisitError(error: unknown): boolean {
  if (error instanceof VisitApiError) {
    if (error.status === 429) return true;
    if (error.status >= 500) return true;
    return false;
  }
  // Network-level failure (anything that is not VisitApiError) is retryable.
  return true;
}

export type ReplayPostFn = (input: PostVisitInput) => Promise<unknown>;

/**
 * Replay the queue once per queued item with its original client_uuid.
 * Removes entries on success or on non-retryable 4xx, keeps entries on
 * 429, 5xx or network failure. Returns the remaining queue.
 */
export async function replayPendingVisits(
  postFn: ReplayPostFn = postVisit,
): Promise<PostVisitInput[]> {
  let queued: PostVisitInput[] = [];
  try {
    queued = loadPendingVisits();
  } catch {
    return [];
  }
  for (const item of queued) {
    try {
      await postFn(item);
      removePendingVisit(item.client_uuid);
    } catch (error) {
      if (error instanceof VisitApiError) {
        if (error.status === 429) {
          continue;
        }
        if (error.status >= 500) {
          continue;
        }
        if (error.status >= 400 && error.status < 500) {
          try {
            removePendingVisit(item.client_uuid);
          } catch {
            // ignore
          }
          continue;
        }
        continue;
      }
      // Network-level failure keeps the entry for later.
      continue;
    }
  }
  try {
    return loadPendingVisits();
  } catch {
    return [];
  }
}
