import { useCallback, useEffect, useState } from "react";
import { AppState, Linking } from "react-native";
import * as Location from "expo-location";
import * as ImagePicker from "expo-image-picker";
import {
  allPermissionsGranted,
  loadPermissionsOnboardingSeen,
  normalizePermissionInfo,
  persistPermissionsOnboardingSeen,
  requestPermissionFor,
  shouldAutoOpenPermissionsDialog,
  shouldCloseFocusedPermissionDialog,
  type PermissionId,
  type PermissionInfo,
  type PermissionRequesters,
  type PermissionStatuses,
} from "../lib/permissions";

export type UsePermissionsResult = {
  statuses: PermissionStatuses;
  ready: boolean;
  dialogOpen: boolean;
  focused: PermissionId | null;
  openDialog: (focus?: PermissionId | null) => void;
  closeDialog: () => Promise<void>;
  requestPermission: (id: PermissionId) => Promise<boolean>;
  refreshPermissions: () => Promise<PermissionStatuses>;
  openSettings: () => Promise<void>;
};

const UNKNOWN_PERMISSION: PermissionInfo = {
  granted: false,
  canAskAgain: true,
  status: "undetermined",
};

const UNAVAILABLE_NOTIFICATION: PermissionInfo = {
  granted: true,
  canAskAgain: false,
  status: "granted",
};

const INITIAL_STATUSES: PermissionStatuses = {
  location: { ...UNKNOWN_PERMISSION },
  notifications: { ...UNKNOWN_PERMISSION },
  camera: { ...UNKNOWN_PERMISSION },
};

async function readLocationPermission(): Promise<PermissionInfo> {
  try {
    return normalizePermissionInfo(await Location.getForegroundPermissionsAsync());
  } catch {
    return { ...UNKNOWN_PERMISSION };
  }
}

async function readCameraPermission(): Promise<PermissionInfo> {
  try {
    return normalizePermissionInfo(await ImagePicker.getCameraPermissionsAsync());
  } catch {
    return { ...UNKNOWN_PERMISSION };
  }
}

async function readNotificationPermission(): Promise<PermissionInfo> {
  try {
    const mod = await import("expo-location/next");
    return normalizePermissionInfo(await mod.Location.getNotificationPermissions());
  } catch {
    // Notification permission helpers are unavailable on some targets
    // (for example Expo Go iOS); do not block those clients.
    return { ...UNAVAILABLE_NOTIFICATION };
  }
}

async function readAllPermissions(): Promise<PermissionStatuses> {
  const [location, notifications, camera] = await Promise.all([
    readLocationPermission(),
    readNotificationPermission(),
    readCameraPermission(),
  ]);
  return { location, notifications, camera };
}

const PERMISSION_REQUESTERS: PermissionRequesters = {
  location: () => Location.requestForegroundPermissionsAsync(),
  notifications: async () => {
    const mod = await import("expo-location/next");
    return mod.Location.requestNotificationPermissions();
  },
  camera: () => ImagePicker.requestCameraPermissionsAsync(),
};

/**
 * Read and request runtime permissions for the onboarding dialog and
 * contextual permission prompts. Also refreshes after returning from
 * Android system settings.
 */
export function usePermissions(): UsePermissionsResult {
  const [statuses, setStatuses] = useState<PermissionStatuses>(INITIAL_STATUSES);
  const [ready, setReady] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [focused, setFocused] = useState<PermissionId | null>(null);

  const refreshPermissions = useCallback(async (): Promise<PermissionStatuses> => {
    const next = await readAllPermissions();
    setStatuses(next);
    return next;
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [seen, next] = await Promise.all([
        loadPermissionsOnboardingSeen(),
        readAllPermissions(),
      ]);
      if (cancelled) return;
      setStatuses(next);
      setReady(true);
      if (shouldAutoOpenPermissionsDialog({ seen, statuses: next })) {
        setFocused(null);
        setDialogOpen(true);
      } else if (!seen && allPermissionsGranted(next)) {
        void persistPermissionsOnboardingSeen();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void refreshPermissions();
      }
    });
    return () => subscription.remove();
  }, [refreshPermissions]);

  useEffect(() => {
    if (!dialogOpen) return;
    if (
      !shouldCloseFocusedPermissionDialog(focused, statuses) &&
      !allPermissionsGranted(statuses)
    ) {
      return;
    }
    setDialogOpen(false);
    setFocused(null);
    void persistPermissionsOnboardingSeen();
  }, [dialogOpen, focused, statuses]);

  const openDialog = useCallback((focus: PermissionId | null = null) => {
    setFocused(focus);
    setDialogOpen(true);
  }, []);

  const closeDialog = useCallback(async () => {
    setDialogOpen(false);
    setFocused(null);
    await persistPermissionsOnboardingSeen();
  }, []);

  const requestPermission = useCallback(
    async (id: PermissionId): Promise<boolean> => {
      const current = statuses[id];
      const next = await requestPermissionFor(id, current, PERMISSION_REQUESTERS);
      if (next == null) return current.granted;
      setStatuses((prev) => ({ ...prev, [id]: next }));
      return next.granted;
    },
    [statuses],
  );

  const openSettings = useCallback(async () => {
    try {
      await Linking.openSettings();
    } catch {
      // Settings can be unavailable in test hosts; keep the dialog open.
    }
  }, []);

  return {
    statuses,
    ready,
    dialogOpen,
    focused,
    openDialog,
    closeDialog,
    requestPermission,
    refreshPermissions,
    openSettings,
  };
}
