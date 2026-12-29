import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import * as Network from "expo-network";
import {
  loadPendingVisits,
  subscribePendingVisitsChanged,
  subscribeSyncedVisits,
  syncPendingVisits,
} from "../lib/pendingVisits";
import type { VisitSuccess } from "../lib/api";

const RETRY_INTERVAL_MS = 15000;

/**
 * Sync offline-collected visits whenever connectivity returns, the app
 * becomes active, or periodically while the queue is non-empty.
 */
export function usePendingVisitSync(onSynced: (visits: VisitSuccess[]) => void): void {
  const onSyncedRef = useRef(onSynced);
  onSyncedRef.current = onSynced;

  useEffect(() => {
    let disposed = false;
    let running = false;
    let online = true;
    let networkSub: { remove: () => void } | null = null;

    const readOnline = async () => {
      try {
        const state = await Network.getNetworkStateAsync();
        online =
          state.isConnected !== false && state.isInternetReachable !== false;
      } catch {
        online = true;
      }
    };

    const syncNow = async () => {
      if (disposed || running || !online) return;
      if (AppState.currentState && AppState.currentState !== "active") return;
      running = true;
      try {
        const queued = await loadPendingVisits();
        if (queued.length === 0) return;
        await syncPendingVisits();
      } catch {
        // Queue helpers keep entries on network or storage failures.
      } finally {
        running = false;
      }
    };

    const unsubscribeSynced = subscribeSyncedVisits((visits) => {
      if (disposed) return;
      onSyncedRef.current?.(visits);
    });
    const unsubscribeChanged = subscribePendingVisitsChanged(() => {
      void syncNow();
    });
    const appSub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void readOnline().then(syncNow);
      }
    });

    try {
      networkSub = Network.addNetworkStateListener((state) => {
        online =
          state.isConnected !== false && state.isInternetReachable !== false;
        if (online) void syncNow();
      });
    } catch {
      // Fall back to interval retries.
    }

    void readOnline().then(syncNow);
    const timer = setInterval(() => {
      void readOnline().then(syncNow);
    }, RETRY_INTERVAL_MS);

    return () => {
      disposed = true;
      unsubscribeSynced();
      unsubscribeChanged();
      appSub.remove();
      try {
        networkSub?.remove();
      } catch {
        // ignore cleanup failure
      }
      clearInterval(timer);
    };
  }, []);
}
