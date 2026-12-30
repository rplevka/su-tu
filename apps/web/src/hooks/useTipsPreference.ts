import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { patchPreferences, showTipsOnStartup, type MeResponse } from "../lib/api";
import { loadLocalShowTips, persistLocalShowTips } from "../lib/tipsPreference";

type UseTipsPreferenceOptions = {
  authed: boolean;
  me?: MeResponse;
  meLoading?: boolean;
};

/**
 * Resolve startup tips from account preferences with device-local fallback.
 * Updates write local storage immediately and sync the account when signed in.
 */
export function useTipsPreference({
  authed,
  me,
  meLoading = false,
}: UseTipsPreferenceOptions) {
  const qc = useQueryClient();
  const [localEnabled, setLocalEnabled] = useState<boolean>(() => loadLocalShowTips());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const accountValue = me?.preferences?.show_tips_on_startup;
  const showTips =
    typeof accountValue === "boolean"
      ? showTipsOnStartup(me?.preferences)
      : localEnabled;
  const ready = !authed || !meLoading;

  useEffect(() => {
    if (typeof accountValue !== "boolean") return;
    setLocalEnabled(accountValue);
    persistLocalShowTips(accountValue);
  }, [accountValue]);

  const setShowTips = useCallback(
    async (enabled: boolean) => {
      setLocalEnabled(enabled);
      persistLocalShowTips(enabled);
      setError(false);
      if (!authed) return;
      setSaving(true);
      try {
        const updated = await patchPreferences({ show_tips_on_startup: enabled });
        qc.setQueryData(["me"], updated);
      } catch {
        setError(true);
      } finally {
        setSaving(false);
      }
    },
    [authed, qc],
  );

  return { showTips, ready, saving, error, setShowTips };
}
