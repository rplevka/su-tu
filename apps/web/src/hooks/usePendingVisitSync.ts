import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  loadPendingVisits,
  subscribePendingVisitsChanged,
  subscribeSyncedVisits,
  syncPendingVisits,
} from "../lib/pendingVisits";

const RETRY_INTERVAL_MS = 15000;

/**
 * Sync offline-collected visits whenever the browser returns online,
 * the tab becomes visible, the route changes, or periodically while queued.
 */
export function usePendingVisitSync(): void {
  const queryClient = useQueryClient();
  const location = useLocation();

  useEffect(() => {
    let disposed = false;
    let running = false;

    const isOnline = () => {
      try {
        return typeof navigator === "undefined" || navigator.onLine !== false;
      } catch {
        return true;
      }
    };

    const syncNow = async () => {
      if (disposed || running || !isOnline()) return;
      if (loadPendingVisits().length === 0) return;
      running = true;
      try {
        await syncPendingVisits();
      } catch {
        // Queue helpers keep entries on network failures.
      } finally {
        running = false;
      }
    };

    const unsubscribeSynced = subscribeSyncedVisits(() => {
      if (disposed) return;
      void queryClient.invalidateQueries({ queryKey: ["visits", "me"] });
      void queryClient.invalidateQueries({ queryKey: ["me", "stats"] });
      void queryClient.invalidateQueries({ queryKey: ["me"] });
      void queryClient.invalidateQueries({ queryKey: ["achievements", "me"] });
      void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    });
    const unsubscribeChanged = subscribePendingVisitsChanged(() => {
      void syncNow();
    });
    const onOnline = () => {
      void syncNow();
    };
    const onVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void syncNow();
      }
    };

    if (typeof window !== "undefined") {
      window.addEventListener("online", onOnline);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    void syncNow();
    const timer = setInterval(() => {
      void syncNow();
    }, RETRY_INTERVAL_MS);

    return () => {
      disposed = true;
      unsubscribeSynced();
      unsubscribeChanged();
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onOnline);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
      clearInterval(timer);
    };
  }, [location.pathname, queryClient]);
}
