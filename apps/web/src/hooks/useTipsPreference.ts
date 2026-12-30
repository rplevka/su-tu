import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { patchPreferences, type MeResponse } from "../lib/api";
import {
  loadLocalShowTips,
  loadLocalShowTipsPendingSync,
  persistLocalShowTips,
  persistLocalShowTipsPendingSync,
  resolveShowTipsPreference,
} from "../lib/tipsPreference";

type UseTipsPreferenceOptions = {
  authed: boolean;
  me?: MeResponse;
  meLoading?: boolean;
};

/**
 * Resolve startup tips from account preferences with device-local fallback.
 * Updates write local storage immediately and stay local if account sync fails.
 */
export function useTipsPreference({
  authed,
  me,
  meLoading = false,
}: UseTipsPreferenceOptions) {
  const qc = useQueryClient();
  const [localValue, setLocalValue] = useState<boolean>(() => loadLocalShowTips());
  const [pendingSync, setPendingSync] = useState<boolean>(() => loadLocalShowTipsPendingSync());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const retriedPendingRef = useRef(false);
  const accountValue = me?.preferences?.show_tips_on_startup;
  const meLoaded = me != null;
  const showTips = resolveShowTipsPreference({
    authed,
    meLoaded,
    accountValue,
    pendingSync,
    localValue,
  });
  const ready = !authed || !meLoading;

  // Mirror the resolved account preference locally when no change is pending.
  useEffect(() => {
    if (!authed || !me || pendingSync) return;
    persistLocalShowTips(showTips);
  }, [authed, me, pendingSync, showTips]);

  // Retry one local override from an earlier failed account save on startup.
  useEffect(() => {
    if (!authed || !me || !pendingSync || saving || retriedPendingRef.current) return;
    retriedPendingRef.current = true;
    let cancelled = false;
    const syncedValue = localValue;
    patchPreferences({ show_tips_on_startup: syncedValue })
      .then((updated) => {
        if (cancelled) return;
        qc.setQueryData(["me"], updated);
        setPendingSync(false);
        persistLocalShowTipsPendingSync(false);
      })
      .catch(() => {
        // Keep the local override pending until a later sync succeeds.
      });
    return () => {
      cancelled = true;
    };
  }, [authed, me, pendingSync, saving, localValue, qc]);

  const setShowTips = useCallback(
    async (enabled: boolean) => {
      if (saving) return;
      setLocalValue(enabled);
      persistLocalShowTips(enabled);
      setError(false);
      if (!authed) {
        setPendingSync(false);
        persistLocalShowTipsPendingSync(false);
        return;
      }
      setPendingSync(true);
      persistLocalShowTipsPendingSync(true);
      setSaving(true);
      try {
        const updated = await patchPreferences({ show_tips_on_startup: enabled });
        qc.setQueryData(["me"], updated);
        setPendingSync(false);
        persistLocalShowTipsPendingSync(false);
      } catch {
        setError(true);
      } finally {
        setSaving(false);
      }
    },
    [authed, qc, saving],
  );

  return { showTips, ready, saving, error, setShowTips };
}
