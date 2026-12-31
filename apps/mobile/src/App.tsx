/**
 * Mobile shell per 9.3 + 9.2 + 11 + 13.2. Bottom tabs Map | List | Profile.
 * Map is primary with Collect flow. List shows same filtered POIs.
 * Profile shows login hint when logged out, live GET /me/stats when logged in.
 * Search plus collected-state filters are in-memory only on top of the
 * paged full load - no extra network request per keystroke.
 * Profile management alongside stats plus history: GET /me via fetchMe
 * (fetchProfile alias) showing avatar plus display name plus collected count
 * plus email, PATCH /me with display_name via patchMe (updateProfile alias)
 * behind profile-name-edit plus profile-inline-name plus edit-save and
 * edit-error, GET /me/export via fetchExport (exportProfile alias) with
 * export-btn plus profile-export surfacing export-data plus export-result
 * and export-error, DELETE /me via deleteMe (deleteProfile alias) with
 * delete-account plus profile-delete guarded by delete-confirm-modal plus
 * delete-confirm plus delete-cancel and delete-error, local logout clears
 * cached profile.
 * History undo: DELETE /visits/{id} via deleteVisit with per-row Undo plus
 * confirm-undo plus undo-error inline display, reloads visits plus stats on
 * success, keeps the row on 403 plus 404 plus 410 without clearing the list.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Image,
  Modal,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import {
  haversineMeters,
  sortAchievementsByCompletion,
  t as tr,
  topAchievements,
  type Locale,
} from "@su-tu/shared";
import { SvgUri } from "react-native-svg";
import MapScreen, { CZ_INITIAL_REGION } from "./screens/MapScreen";
import { StartupTipsModal } from "./components/StartupTipsModal";
import { ChangelogModal } from "./components/ChangelogModal";
import { PermissionsDialog } from "./components/PermissionsDialog";
import { FunnelIcon, GearIcon } from "./components/MapIcons";
import { useLocation } from "./hooks/useLocation";
import { usePermissions } from "./hooks/usePermissions";
import { usePendingVisitSync } from "./hooks/usePendingVisitSync";
import { getInitialLocale, loadStoredLocale, persistLocale } from "./lib/locale";
import {
  formatDistance,
  getInitialUnits,
  loadStoredUnits,
  persistUnits,
  type Units,
} from "./lib/units";
import {
  loadStoredShowTips,
  loadStoredShowTipsPendingSync,
  persistShowTips,
  persistShowTipsPendingSync,
  resolveStartupTipsPreference,
} from "./lib/tipsPreference";
import {
  shouldRunPendingLocate,
  startupLocationAction,
} from "./lib/permissions";
import {
  bboxFromRegion,
  buildVisitHistory,
  filterPoisByCategory,
  filterPoisByCollected,
  filterPoisBySearch,
  sortPoisForList,
  type CollectedFilter,
} from "./lib/clustering";
import { isDetailedViewport } from "./lib/pagedPois";
import {
  deleteMe,
  deleteVisit,
  fetchAllPois,
  fetchAuthConfig,
  fetchCategories,
  fetchExport,
  fetchLeaderboard,
  fetchMe,
  fetchMyAchievements,
  fetchMyLeaderboard,
  fetchMyVisits,
  fetchPoiById,
  fetchStats,
  assetUrl,
  avatarUrl,
  deleteAvatar,
  getAccessToken,
  login,
  logout,
  patchMe,
  patchPreferences,
  register,
  uploadAvatar,
  type Category,
  type AchievementsMeResponse,
  type ActivityAchievement,
  type EarnedAchievement,
  type LeaderboardItem,
  type MeResponse,
  type MyVisit,
  type PoiFeature,
  type RegistrationMode,
  type StatsResponse,
  type VisitSuccess,
} from "./lib/api";

type Tab = "map" | "list" | "profile";

const ACHIEVEMENT_COLLAPSED_LIMIT = 10;

const INITIAL_BBOX = bboxFromRegion(CZ_INITIAL_REGION);

export default function App() {
  const [locale, setLocaleState] = useState<Locale>(() => getInitialLocale());
  const [units, setUnitsState] = useState<Units>(() => getInitialUnits());
  const t = useCallback(
    (key: Parameters<typeof tr>[1], params?: Record<string, string | number>) =>
      tr(locale, key, params),
    [locale],
  );
  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    void persistLocale(l);
  }, []);
  const setUnits = useCallback((u: Units) => {
    setUnitsState(u);
    void persistUnits(u);
  }, []);
  useEffect(() => {
    let cancelled = false;
    loadStoredLocale().then((stored) => {
      if (!cancelled && stored) setLocaleState(stored);
    });
    loadStoredUnits().then((stored) => {
      if (!cancelled && stored) setUnitsState(stored);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const [activeTab, setActiveTab] = useState<Tab>("map");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [showTipsOnStartup, setShowTipsOnStartupState] = useState(true);
  const [tipsOpen, setTipsOpen] = useState(false);
  const [startupTipsWanted, setStartupTipsWanted] = useState(false);
  const [tipsPrefSaving, setTipsPrefSaving] = useState(false);
  const [tipsPrefError, setTipsPrefError] = useState<string | null>(null);
  const tipsStartupHandledRef = useRef(false);
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [collectedFilter, setCollectedFilter] = useState<CollectedFilter>("all");
  const [visitsUnauthorized, setVisitsUnauthorized] = useState(true);
  const [bbox, setBbox] = useState<string>(INITIAL_BBOX);
  const [categories, setCategories] = useState<Category[]>([]);
  const [pois, setPois] = useState<PoiFeature[]>([]);
  const [truncated, setTruncated] = useState(false);
  const requestSeq = useRef(0);
  const [visits, setVisits] = useState<MyVisit[]>([]);
  const [visitPoiNames, setVisitPoiNames] = useState<Record<number, string>>({});
  const [visitedIds, setVisitedIds] = useState<Set<number>>(new Set());
  const [selected, setSelected] = useState<PoiFeature | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [statsUnauthorized, setStatsUnauthorized] = useState(false);
  const [myLeaderboard, setMyLeaderboard] = useState<LeaderboardItem | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardItem[]>([]);
  const [achievements, setAchievements] = useState<AchievementsMeResponse | null>(null);
  const [achievementsLoading, setAchievementsLoading] = useState(false);
  const [achievementsError, setAchievementsError] = useState<string | null>(null);
  const [showAllRivers, setShowAllRivers] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [pointsLoading, setPointsLoading] = useState(false);
  const [pointsError, setPointsError] = useState<string | null>(null);
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);
  const [pointsRefresh, setPointsRefresh] = useState(0);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [registerEmail, setRegisterEmail] = useState("");
  const [registerPassword, setRegisterPassword] = useState("");
  const [registerDisplayName, setRegisterDisplayName] = useState("");
  const [registerInviteCode, setRegisterInviteCode] = useState("");
  const [registrationMode, setRegistrationMode] = useState<RegistrationMode | null>(null);
  const [registrationModeError, setRegistrationModeError] = useState<string | null>(null);
  const [registrationModeLoading, setRegistrationModeLoading] = useState(false);
  const [configRefresh, setConfigRefresh] = useState(0);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [registerBusy, setRegisterBusy] = useState(false);
  const [profile, setProfile] = useState<MeResponse | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const [editNameMode, setEditNameMode] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editSuccess, setEditSuccess] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [exportJson, setExportJson] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [confirmUndoId, setConfirmUndoId] = useState<number | null>(null);
  const [undoBusyId, setUndoBusyId] = useState<number | null>(null);
  const [undoErrors, setUndoErrors] = useState<Record<number, string>>({});

  const { position, error: locationError, loading: locating, locate } = useLocation();
  const permissions = usePermissions();

  const autoLocatedRef = useRef(false);
  const pendingLocateRef = useRef(false);
  useEffect(() => {
    if (autoLocatedRef.current) return;
    const action = startupLocationAction({
      ready: permissions.ready,
      dialogOpen: permissions.dialogOpen,
      locationGranted: permissions.statuses.location.granted,
    });
    if (action === "wait") return;
    autoLocatedRef.current = true;
    if (action === "locate") {
      void locate();
    }
  }, [locate, permissions.dialogOpen, permissions.ready, permissions.statuses.location.granted]);

  useEffect(() => {
    if (
      !shouldRunPendingLocate({
        pending: pendingLocateRef.current,
        locationGranted: permissions.statuses.location.granted,
        dialogOpen: permissions.dialogOpen,
      })
    ) {
      return;
    }
    pendingLocateRef.current = false;
    void locate();
  }, [locate, permissions.dialogOpen, permissions.statuses.location.granted]);

  const handleLocatePress = useCallback(() => {
    if (!permissions.statuses.location.granted) {
      pendingLocateRef.current = true;
      permissions.openDialog("location");
      return;
    }
    pendingLocateRef.current = false;
    locate();
  }, [locate, permissions.openDialog, permissions.statuses.location.granted]);

  const handlePermissionsClose = useCallback(() => {
    pendingLocateRef.current = false;
    void permissions.closeDialog();
  }, [permissions.closeDialog]);

  useEffect(() => {
    let cancelled = false;
    async function loadStartupTips() {
      const local = await loadStoredShowTips();
      const pendingSync = await loadStoredShowTipsPendingSync();
      let next = local ?? true;
      try {
        const token = await getAccessToken();
        if (token) {
          const me = await fetchMe();
          if (cancelled) return;
          setProfile(me);
          const accountPrefs = me.preferences;
          const accountValue = accountPrefs?.show_tips_on_startup;
          next = resolveStartupTipsPreference({
            pendingSync,
            localValue: local,
            accountLoaded: true,
            accountValue,
          });
          if (pendingSync && local !== null && accountValue !== local) {
            try {
              const updated = await patchPreferences({ show_tips_on_startup: local });
              if (cancelled) return;
              setProfile(updated);
              await persistShowTipsPendingSync(false);
            } catch {
              // Keep the local override pending until a later sync succeeds.
            }
          } else {
            await persistShowTips(next);
            await persistShowTipsPendingSync(false);
          }
        }
      } catch {
        // Fall back to the device-local preference when profile sync fails.
      }
      if (cancelled) return;
      setShowTipsOnStartupState(next);
      if (!tipsStartupHandledRef.current) {
        tipsStartupHandledRef.current = true;
        setStartupTipsWanted(next);
      }
    }
    void loadStartupTips();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!startupTipsWanted || !permissions.ready || permissions.dialogOpen) return;
    const next = startupTipsWanted;
    setStartupTipsWanted(false);
    if (next) setTipsOpen(true);
  }, [permissions.dialogOpen, permissions.ready, startupTipsWanted]);

  useEffect(() => {
    let cancelled = false;
    fetchCategories()
      .then((cats) => {
        if (!cancelled) setCategories(cats);
      })
      .catch(() => {
        if (!cancelled) setCategories([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const requestId = ++requestSeq.current;
    const detailed = isDetailedViewport(bbox);
    setLoading(true);
    // Keep the previous error visible while the next viewport loads so the
    // banner does not flash on every viewport change.

    const timer = setTimeout(() => {
      async function load() {
        try {
          // Always load the visible bbox. Detailed views page through the
          // whole result; wide country views stop after the first page so
          // the map can render points immediately.
          const data = await fetchAllPois({
            bbox: detailed ? bbox : undefined,
            category: activeCategory ?? undefined,
            status: "published",
            limit: 100,
            offset: 0,
            pageSize: 100,
            maxPages: detailed ? 500 : 1,
            shouldStop: () => cancelled || requestId !== requestSeq.current,
          });
          if (!cancelled && requestId === requestSeq.current) {
            const features = data.features ?? [];
            const total = data.total ?? features.length;
            setPois(features);
            setTruncated(total > features.length);
            setError(null);
          }
        } catch (e) {
          if (!cancelled && requestId === requestSeq.current) {
            setError(e instanceof Error ? e.message : "Failed to load POIs");
            setPois([]);
            setTruncated(false);
          }
        } finally {
          if (!cancelled && requestId === requestSeq.current) setLoading(false);
        }
      }
      void load();
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [bbox, activeCategory]);

  useEffect(() => {
    let cancelled = false;
    fetchMyVisits()
      .then((fetched) => {
        if (!cancelled) {
          setVisits(fetched);
          setVisitedIds(new Set(fetched.map((v) => v.poi_id)));
          setVisitsUnauthorized(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setVisits([]);
          setVisitedIds(new Set());
          // Tolerate logged-out state: without visits the collected selector
          // cannot filter, so callers show all (see filteredPois below).
          setVisitsUnauthorized(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // Registration mode comes from GET /auth/config when the profile tab
    // opens, and again when the config retry control bumps configRefresh.
    // Unknown or failed mode never guesses "open": that would render a form
    // that only fails at POST when the API is invite-only. Leaving invite mode
    // drops any pasted code so a hidden value can never travel as invite_token.
    if (activeTab !== "profile") return;
    let cancelled = false;
    setRegistrationModeLoading(true);
    fetchAuthConfig()
      .then((cfg) => {
        if (cancelled) return;
        setRegistrationMode(cfg.registration_mode);
        if (cfg.registration_mode !== "invite") setRegisterInviteCode("");
        setRegistrationModeError(null);
      })
      .catch((e) => {
        if (cancelled) return;
        setRegistrationMode(null);
        setRegistrationModeError(e instanceof Error ? e.message : "Failed to load config");
      })
      .finally(() => {
        if (!cancelled) setRegistrationModeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, configRefresh]);

  useEffect(() => {
    if (activeTab !== "profile") return;
    let cancelled = false;
    async function loadStats() {
      setStatsLoading(true);
      setStatsError(null);
      try {
        const data = await fetchStats();
        if (!cancelled) {
          setStats(data);
          setStatsUnauthorized(false);
        }
      } catch (e) {
        if (!cancelled) {
          if (e instanceof Error && e.message === "unauthorized") {
            setStatsUnauthorized(true);
            setStats(null);
          } else {
            setStatsError(e instanceof Error ? e.message : "Failed to load stats");
          }
        }
      } finally {
        if (!cancelled) setStatsLoading(false);
      }
    }
    async function loadProfile() {
      setProfileLoading(true);
      setProfileError(null);
      try {
        // GET /me for the logged-in profile card - display name plus email.
        const me = await fetchMe();
        if (!cancelled) {
          setProfile(me);
        }
      } catch (e) {
        if (!cancelled) {
          if (e instanceof Error && e.message === "unauthorized") {
            setProfile(null);
          } else {
            setProfileError(e instanceof Error ? e.message : "Failed to load profile");
          }
        }
      } finally {
        if (!cancelled) setProfileLoading(false);
      }
    }
    loadStats();
    loadProfile();
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  useEffect(() => {
    // Points card plus top-10 list load only for the active profile tab with
    // an authenticated session. visitsUnauthorized flips to false after the
    // first GET /visits/me succeeds, so logged-out users never hit these paths.
    if (activeTab !== "profile" || visitsUnauthorized) return;
    let cancelled = false;
    // Two independent requests: a board failure must not hide the personal
    // totals that succeeded, and vice versa. Each card owns its error state.
    async function loadPoints() {
      setPointsLoading(true);
      setPointsError(null);
      try {
        const mine = await fetchMyLeaderboard({ period: "all" });
        if (!cancelled) setMyLeaderboard(mine);
      } catch (e) {
        if (!cancelled) {
          if (e instanceof Error && e.message === "unauthorized") {
            setMyLeaderboard(null);
          } else {
            setPointsError(e instanceof Error ? e.message : "Failed to load points");
          }
        }
      } finally {
        if (!cancelled) setPointsLoading(false);
      }
    }
    async function loadBoard() {
      setBoardLoading(true);
      setBoardError(null);
      try {
        const top = await fetchLeaderboard({ period: "all", limit: 10 });
        if (!cancelled) setLeaderboard(top.items ?? []);
      } catch (e) {
        if (!cancelled) {
          if (e instanceof Error && e.message === "unauthorized") {
            setLeaderboard([]);
          } else {
            setLeaderboard([]);
            setBoardError(e instanceof Error ? e.message : "Failed to load leaderboard");
          }
        }
      } finally {
        if (!cancelled) setBoardLoading(false);
      }
    }
    async function loadAchievements() {
      setAchievementsLoading(true);
      setAchievementsError(null);
      try {
        const data = await fetchMyAchievements();
        if (!cancelled) setAchievements(data);
      } catch (e) {
        if (!cancelled) {
          if (e instanceof Error && e.message === "unauthorized") {
            setAchievements(null);
          } else {
            setAchievementsError(e instanceof Error ? e.message : "Failed to load achievements");
          }
        }
      } finally {
        if (!cancelled) setAchievementsLoading(false);
      }
    }
    loadPoints();
    loadBoard();
    loadAchievements();
    return () => {
      cancelled = true;
    };
  }, [activeTab, visitsUnauthorized, pointsRefresh]);

  const handleLogin = useCallback(async () => {
    setLoginBusy(true);
    setLoginError(null);
    try {
      await login(email, password);
      const fetched = await fetchMyVisits();
      setVisits(fetched);
      setVisitedIds(new Set(fetched.map((v) => v.poi_id)));
      setVisitsUnauthorized(false);
      const data = await fetchStats();
      setStats(data);
      setStatsUnauthorized(false);
      setStatsError(null);
      try {
        const me = await fetchMe();
        setProfile(me);
        setProfileError(null);
      } catch {
        // keep stats even when GET /me fails - profile card shows its own error
      }
    } catch (e) {
      setLoginError(e instanceof Error ? e.message : "Login failed");
    } finally {
      setLoginBusy(false);
    }
  }, [email, password]);

  const handleLogout = useCallback(async () => {
    try {
      await logout();
    } finally {
      setStats(null);
      setVisits([]);
      setVisitedIds(new Set());
      setVisitsUnauthorized(true);
      setStatsUnauthorized(true);
      setStatsError(null);
      setMyLeaderboard(null);
      setLeaderboard([]);
      setAchievements(null);
      setAchievementsError(null);
      setAchievementsLoading(false);
      setPointsError(null);
      setPointsLoading(false);
      setBoardError(null);
      setBoardLoading(false);
      setLoginError(null);
      setRegisterError(null);
      setRegisterInviteCode("");
      // logout clears the cached profile so the UI returns to logged-out state
      setProfile(null);
      setProfileError(null);
      setEditName("");
      setEditNameMode(false);
      setEditError(null);
      setEditSuccess(null);
      setExportJson(null);
      setExportError(null);
      setConfirmDelete(false);
      setDeleteError(null);
      setConfirmUndoId(null);
      setUndoBusyId(null);
      setUndoErrors({});
    }
  }, []);

  const handleRegister = useCallback(async () => {
    setRegisterBusy(true);
    setRegisterError(null);
    try {
      // Posts email plus password plus display name to /auth/register (201
      // with display_name), then auto-logins with the same credentials
      // inside register() which stores the SecureStore access plus refresh
      // pair and refetches visits plus stats. Only invite mode sends the
      // pasted code as invite_token; open mode never forwards residue from a
      // previously selected invite mode, so the server sees a plain register.
      await register(
        registerEmail,
        registerPassword,
        registerDisplayName,
        registrationMode === "invite" ? registerInviteCode.trim() : "",
      );
      const fetched = await fetchMyVisits();
      setVisits(fetched);
      setVisitedIds(new Set(fetched.map((v) => v.poi_id)));
      setVisitsUnauthorized(false);
      const data = await fetchStats();
      setStats(data);
      setStatsUnauthorized(false);
      setStatsError(null);
      try {
        const me = await fetchMe();
        setProfile(me);
        setProfileError(null);
      } catch {
        // keep stats even when GET /me fails - profile card shows its own error
      }
    } catch (e) {
      // Inline form error without navigation - duplicate-email (409) and
      // validation failures (422) stay on the register form.
      const setErr = setRegisterError;
      setErr(e instanceof Error ? e.message : "Register failed");
    } finally {
      setRegisterBusy(false);
    }
  }, [
    registerEmail,
    registerPassword,
    registerDisplayName,
    registerInviteCode,
    registrationMode,
  ]);

  const handleSaveDisplayName = useCallback(async () => {
    // PATCH /me with display_name - inline edit-error stays under the name row.
    const next = editName.trim();
    if (!next || editBusy) return;
    setEditBusy(true);
    setEditError(null);
    setEditSuccess(null);
    try {
      const updated = await patchMe(next);
      setProfile(updated);
      setEditSuccess(t("auth.savedAs", { name: updated.display_name }));
      setEditName("");
      setEditNameMode(false);
      setProfileError(null);
    } catch (e) {
      setEditError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setEditBusy(false);
    }
  }, [editName, editBusy, t]);

  const handleSetShowTips = useCallback(
    async (enabled: boolean) => {
      if (tipsPrefSaving) return;
      setShowTipsOnStartupState(enabled);
      setTipsPrefError(null);
      await persistShowTips(enabled);
      if (!profile) {
        await persistShowTipsPendingSync(false);
        return;
      }
      setTipsPrefSaving(true);
      await persistShowTipsPendingSync(true);
      try {
        const updated = await patchPreferences({ show_tips_on_startup: enabled });
        setProfile(updated);
        await persistShowTipsPendingSync(false);
      } catch {
        setTipsPrefError(t("error.saveFailed"));
      } finally {
        setTipsPrefSaving(false);
      }
    },
    [profile, t, tipsPrefSaving],
  );

  const handlePickAvatar = useCallback(async () => {
    if (avatarBusy) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
      });
      const asset = picked.canceled ? null : picked.assets?.[0];
      if (!asset?.uri) return;
      // Downscale before upload: the API caps avatars at 512 KB.
      const resized = await ImageManipulator.manipulateAsync(
        asset.uri,
        [{ resize: { width: 512 } }],
        { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG, base64: true },
      );
      if (!resized.base64) return;
      await uploadAvatar(resized.base64, "image/jpeg");
      setProfile(await fetchMe());
    } catch {
      setAvatarError(t("profile.avatarFailed"));
    } finally {
      setAvatarBusy(false);
    }
  }, [avatarBusy, t]);

  const handleRemoveAvatar = useCallback(async () => {
    if (avatarBusy) return;
    setAvatarBusy(true);
    setAvatarError(null);
    try {
      await deleteAvatar();
      setProfile(await fetchMe());
    } catch {
      setAvatarError(t("profile.avatarFailed"));
    } finally {
      setAvatarBusy(false);
    }
  }, [avatarBusy, t]);

  const handleExportProfile = useCallback(async () => {
    // GET /me/export - surfaces the exported JSON inline via export-data.
    if (exportBusy) return;
    setExportBusy(true);
    setExportError(null);
    try {
      const data = await fetchExport();
      setExportJson(JSON.stringify(data, null, 2));
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExportBusy(false);
    }
  }, [exportBusy]);

  const handleDeleteAccount = useCallback(async () => {
    // DELETE /me guarded by a confirm step - first press arms confirm,
    // second press deletes then does a local logout clearing cached profile.
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    if (deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteMe();
      try {
        await logout();
      } finally {
        setProfile(null);
        setProfileError(null);
        setEditName("");
        setEditNameMode(false);
        setEditError(null);
        setEditSuccess(null);
        setExportJson(null);
        setExportError(null);
        setConfirmDelete(false);
        setStats(null);
        setVisits([]);
        setVisitedIds(new Set());
        setVisitsUnauthorized(true);
        setStatsUnauthorized(true);
        setStatsError(null);
        setMyLeaderboard(null);
        setLeaderboard([]);
        setPointsError(null);
        setPointsLoading(false);
        setBoardError(null);
        setBoardLoading(false);
        setLoginError(null);
        setRegisterError(null);
        setRegisterInviteCode("");
        setConfirmUndoId(null);
        setUndoBusyId(null);
        setUndoErrors({});
      }
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setDeleteBusy(false);
    }
  }, [confirmDelete, deleteBusy]);

  const handleCancelDelete = useCallback(() => {
    setConfirmDelete(false);
    setDeleteError(null);
  }, []);

  const handleUndoVisit = useCallback(
    async (visitId: number) => {
      // Undo of own recent visit from Profile history - first press asks for
      // confirm, second press sends DELETE /visits/{id} via deleteVisit.
      // On success reloads visits via fetchMyVisits and stats via fetchStats.
      // On 403 forbidden plus 404 not-found plus 410 expired shows an inline
      // row-level undo-error without clearing the list - the row stays.
      if (confirmUndoId !== visitId) {
        setConfirmUndoId(visitId);
        return;
      }
      if (undoBusyId != null) return;
      setUndoBusyId(visitId);
      setUndoErrors((prev) => {
        if (!(visitId in prev)) return prev;
        const next = { ...prev };
        delete next[visitId];
        return next;
      });
      try {
        await deleteVisit(visitId);
        setConfirmUndoId(null);
        const fetched = await fetchMyVisits();
        setVisits(fetched);
        setVisitedIds(new Set(fetched.map((v) => v.poi_id)));
        setVisitsUnauthorized(false);
        try {
          const data = await fetchStats();
          setStats(data);
          setStatsUnauthorized(false);
          setStatsError(null);
        } catch {
          // keep reloaded visits even when stats reload fails
        }
        // Undo reverses points server-side - refresh the points card and board
        // while the profile tab stays active.
        setPointsRefresh((n) => n + 1);
        setUndoErrors((prev) => {
          if (!(visitId in prev)) return prev;
          const next = { ...prev };
          delete next[visitId];
          return next;
        });
      } catch (e) {
        // Row-level error on 403 plus 404 plus 410 - keep the row and keep
        // the list, only surface the inline undo-error for this visit id.
        // deleteVisit message already contains status plus body snippet.
        const msg = e instanceof Error ? e.message : "Undo failed";
        setUndoErrors((prev) => ({ ...prev, [visitId]: msg }));
      } finally {
        setUndoBusyId(null);
      }
    },
    [confirmUndoId, undoBusyId],
  );

  const handleCancelUndo = useCallback((visitId: number) => {
    setConfirmUndoId((prev) => (prev === visitId ? null : prev));
    setUndoErrors((prev) => {
      if (!(visitId in prev)) return prev;
      const next = { ...prev };
      delete next[visitId];
      return next;
    });
  }, []);

  const handleRegionChange = useCallback((nextBbox: string) => {
    setBbox(nextBbox);
  }, []);

  const handleCategoryChange = useCallback((slug: string | null) => {
    setActiveCategory(slug);
    setSelected(null);
  }, []);

  const handleCollected = useCallback((visit: VisitSuccess) => {
    // A successful online collect or queued replay proves the session works,
    // even if the initial visits fetch failed while the device was offline.
    setVisitsUnauthorized(false);
    setVisitedIds((prev) => {
      if (prev.has(visit.poi_id)) return prev;
      const next = new Set(prev);
      next.add(visit.poi_id);
      return next;
    });
    setVisits((prev) => {
      if (prev.some((v) => v.poi_id === visit.poi_id)) return prev;
      const entry: MyVisit = {
        id: visit.id,
        poi_id: visit.poi_id,
        visited_at: visit.visited_at ?? undefined,
        distance_m: visit.distance_m ?? undefined,
      };
      return [...prev, entry];
    });
    // Points and rank changed server-side - refresh them on the next profile
    // render instead of waiting for a tab switch.
    setPointsRefresh((n) => n + 1);
  }, []);

  usePendingVisitSync(
    useCallback(
      (visits: VisitSuccess[]) => {
        for (const visit of visits) handleCollected(visit);
      },
      [handleCollected],
    ),
  );

  const handleSearchChange = useCallback((value: string) => {
    // In-memory only - no extra network request per keystroke.
    setSearch(value);
  }, []);

  const handleCollectedFilterChange = useCallback((value: CollectedFilter) => {
    // In-memory only - no extra network request on selector change.
    setCollectedFilter(value);
    setSelected(null);
  }, []);

  const handleClearFilters = useCallback(() => {
    handleSearchChange("");
    handleCategoryChange(null);
    handleCollectedFilterChange("all");
  }, [handleSearchChange, handleCategoryChange, handleCollectedFilterChange]);

  const filteredPois = useMemo(() => {
    // In-memory only: search keystrokes and the All versus Collected versus
    // Not-collected selector never trigger fetchAllPois. The load effect above
    // depends only on [bbox, activeCategory], so typing stays network-free.
    // Category chips are re-applied here so the map and the list share the
    // exact same filtered set.
    const byCategory = filterPoisByCategory(pois, activeCategory);
    // Tolerate logged-out state: when visits need auth, show all instead of
    // an empty collected or a full not-collected list.
    const effectiveVisitedIds = visitsUnauthorized ? null : visitedIds;
    const byCollected = filterPoisByCollected(byCategory, collectedFilter, effectiveVisitedIds);
    return filterPoisBySearch(byCollected, search);
  }, [pois, activeCategory, collectedFilter, search, visitedIds, visitsUnauthorized]);

  const sortedPois = useMemo(() => {
    // List ordering: nearest-first when a position exists, by name otherwise.
    // Map clustering uses filteredPois directly - same filtered set, order
    // only matters for the list.
    return sortPoisForList(filteredPois, position);
  }, [filteredPois, position]);

  const collectedCount = useMemo(() => {
    let n = 0;
    for (const p of filteredPois) {
      if (visitedIds.has(p.properties.id)) n += 1;
    }
    return n;
  }, [filteredPois, visitedIds]);

  useEffect(() => {
    if (activeTab !== "profile" || visits.length === 0) return;
    const known = new Set(pois.map((poi) => poi.properties.id));
    const missing = Array.from(new Set(visits.map((visit) => visit.poi_id))).filter(
      (id) => !known.has(id) && !(id in visitPoiNames),
    );
    if (missing.length === 0) return;
    let cancelled = false;
    Promise.allSettled(missing.slice(0, 50).map((id) => fetchPoiById(id))).then(
      (results) => {
        if (cancelled) return;
        setVisitPoiNames((prev) => {
          const next = { ...prev };
          let changed = false;
          for (const result of results) {
            if (result.status === "fulfilled") {
              const id = result.value.properties.id;
              const name = result.value.properties.name;
              if (next[id] !== name) {
                next[id] = name;
                changed = true;
              }
            }
          }
          return changed ? next : prev;
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [activeTab, visits, pois, visitPoiNames]);
  // Current user id for highlighting the leaderboard row - the leaderboard
  // row is authoritative, the profile id is the fallback before it loads.
  const myUserId = myLeaderboard?.user_id ?? profile?.id ?? null;

  const achievementTitle = (badge: EarnedAchievement): string => {
    if (badge.kind === "top_collector") return t("achievements.topCollector");
    if (badge.kind === "region_top") {
      return t("achievements.regionTop", {
        region: locale === "cs" ? badge.name : badge.name_en,
      });
    }
    if (badge.kind === "poi_podium") {
      if (badge.tier === 1) return t("achievements.firstFinder");
      if (badge.tier === 2) return t("achievements.secondFinder");
      return t("achievements.thirdFinder");
    }
    return locale === "cs" ? badge.name : badge.name_en;
  };

  const achievementDetail = (badge: EarnedAchievement): string => {
    if (badge.kind === "top_collector") {
      return t("achievements.topCollectorDetail", { points: badge.points ?? 0 });
    }
    if (badge.kind === "region_top") {
      return t("achievements.regionTopDetail", { points: badge.points ?? 0 });
    }
    if (badge.kind === "poi_podium") return badge.poi_name ?? badge.name;
    return badge.name;
  };

  const activityProgressLabel = (activity: ActivityAchievement): string => {
    if (activity.earned) return t("achievements.completed");
    if (activity.metric === "weekend_visit") return t("achievements.rule.weekendVisit");
    if (activity.metric === "early_visit") return t("achievements.rule.earlyVisit");
    const unitByGroup: Record<string, Parameters<typeof t>[0]> = {
      unique_places: "achievements.unit.places",
      visits: "achievements.unit.visits",
      first_finder: "achievements.unit.finds",
      springs: "achievements.unit.springs",
      confluences: "achievements.unit.confluences",
      countries: "achievements.unit.countries",
      weekly_streak: "achievements.unit.weeks",
      daily_streak: "achievements.unit.days",
    };
    const unitKey =
      activity.metric === "four_seasons"
        ? "achievements.unit.seasons"
        : activity.metric === "monthly_visits"
          ? "achievements.unit.monthly"
          : unitByGroup[activity.group_key] ?? "achievements.unit.generic";
    return t(unitKey, { value: activity.value, target: activity.target });
  };

  const achievementPercentLabel = (pct: number, earned: boolean): string =>
    t(earned ? "achievements.percentYouEarned" : "achievements.percentAchieved", {
      pct,
    });

  const honors =
    achievements?.earned.filter(
      (badge) =>
        badge.kind === "top_collector" ||
        badge.kind === "region_top" ||
        badge.kind === "poi_podium",
    ) ?? [];
  const allRivers = sortAchievementsByCompletion(achievements?.rivers ?? [], (river) => ({
    value: river.collected,
    target: river.total,
  }));
  const activeRivers = allRivers.filter((river) => river.earned || river.collected > 0);
  const collapsedRivers = topAchievements(activeRivers, ACHIEVEMENT_COLLAPSED_LIMIT);
  const visibleRivers = showAllRivers ? allRivers : collapsedRivers;
  const hiddenRiverCount = allRivers.length - collapsedRivers.length;
  const allActivities = sortAchievementsByCompletion(
    achievements?.activities ?? [],
    (activity) => ({ value: activity.value, target: activity.target }),
  );
  const activeActivities = allActivities.filter(
    (activity) => activity.earned || activity.value > 0,
  );
  const collapsedActivities = topAchievements(activeActivities, ACHIEVEMENT_COLLAPSED_LIMIT);
  const visibleActivities = showAllActivity ? allActivities : collapsedActivities;
  const hiddenActivityCount = allActivities.length - collapsedActivities.length;

  const visitHistory = useMemo(() => {
    // In-memory only - joins already fetched visits with the already loaded
    // POI set, no extra network request to render history. Names resolve
    // from the in-memory POI set first with a POI id fallback, ordered
    // newest-first by visited_at.
    return buildVisitHistory(visits, pois, visitPoiNames);
  }, [visits, pois, visitPoiNames]);

  const renderListItem = useCallback(
    ({ item }: { item: PoiFeature }) => {
      const [lon, lat] = item.geometry.coordinates;
      const collected = visitedIds.has(item.properties.id);
      const distance =
        position != null
          ? haversineMeters(
              { lat: position.lat, lon: position.lon },
              { lat, lon },
            )
          : null;
      return (
        <TouchableOpacity
          style={[styles.row, collected && styles.rowCollected]}
          onPress={() => {
            setSelected(item);
            setActiveTab("map");
          }}
          testID={`list-row-${item.properties.id}`}
        >
          <View style={styles.rowMain}>
            <Text style={styles.rowName}>{item.properties.name}</Text>
            <Text style={styles.rowMeta}>
              {item.properties.category_slug === "soutok"
                ? t("filter.soutok")
                : item.properties.category_slug === "pramen"
                  ? t("filter.pramen")
                  : item.properties.category_slug}{" "}
              {collected
                ? `- ${t("detail.collectedBadge").toLowerCase()}`
                : `- ${t("detail.notCollectedBadge").toLowerCase()}`}
            </Text>
            <Text style={styles.rowMeta}>
              {lat.toFixed(5)}, {lon.toFixed(5)}
              {distance != null
                ? ` - ${t("map.away", { distance: formatDistance(distance, units) })}`
                : ""}
            </Text>
          </View>
        </TouchableOpacity>
      );
    },
    [position, visitedIds, t],
  );

  const hasActiveFilters =
    search.trim().length > 0 || activeCategory !== null || collectedFilter !== "all";

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.content}>
        {truncated && activeTab === "map" && (
          <View
            style={styles.zoomHintOverlay}
            pointerEvents="none"
            testID="filter-zoom-hint"
          >
            <View style={styles.zoomHintBubble}>
              <Text style={styles.zoomHintText}>
                {t("filter.zoomForMore")}
              </Text>
            </View>
          </View>
        )}
        {activeTab === "map" && (
          <MapScreen
            pois={filteredPois}
            visitedIds={visitedIds}
            userLocation={position}
            selected={selected}
            onSelect={setSelected}
            onRegionChange={handleRegionChange}
            locating={locating}
            onLocate={handleLocatePress}
            locationError={locationError}
            onCollected={handleCollected}
            permissionsStatuses={permissions.statuses}
            onPermissionMissing={permissions.openDialog}
            locale={locale}
            units={units}
          />
        )}

        {activeTab === "map" && (
          <>
            <TouchableOpacity
              style={[styles.mapControl, styles.mapControlLeft]}
              onPress={() => setFiltersOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={t("filter.title")}
              testID="open-filters"
            >
              <FunnelIcon />
              {hasActiveFilters && <View style={styles.filterDot} />}
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.mapControl, styles.mapControlRight]}
              onPress={() => setSettingsOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={t("settings.title")}
              testID="open-settings"
            >
              <GearIcon />
            </TouchableOpacity>
          </>
        )}

        {activeTab === "list" && (
          <View style={styles.listWrap}>
            <Text style={styles.listHeader} testID="list-count">
              {loading
                ? t("map.loading")
                : t("map.places", { count: sortedPois.length })}
              {error ? ` - ${t("map.loadFailed")}` : ""}
            </Text>
            {sortedPois.length === 0 && !loading ? (
              <View style={styles.emptyBox} testID="list-empty">
                <Text style={styles.emptyText}>{t("map.listEmpty")}</Text>
              </View>
            ) : (
              <FlatList
                data={sortedPois}
                keyExtractor={(item) => String(item.properties.id)}
                renderItem={renderListItem}
                testID="poi-list"
              />
            )}
          </View>
        )}

        {activeTab === "profile" && (
          <ScrollView
            style={styles.profileWrap}
            contentContainerStyle={styles.profileContent}
            keyboardShouldPersistTaps="handled"
            testID="profile-screen"
          >
            <TouchableOpacity
              onPress={() => setActiveTab("map")}
              accessibilityRole="button"
              testID="profile-back"
            >
              <Text style={styles.profileBack}>{"< " + t("nav.map")}</Text>
            </TouchableOpacity>
            {profile || profileLoading || profileError ? (
              <View style={styles.statsBox} testID="profile-card">
                {profileLoading && !profile ? (
                  <Text style={styles.statsText} testID="profile-loading">
                    {t("profile.loading")}
                  </Text>
                ) : null}
                {profileError ? (
                  <Text style={styles.errorText} testID="profile-error">
                    {profileError}
                  </Text>
                ) : null}
                {profile ? (
                  <View style={styles.profileHeader}>
                    <TouchableOpacity
                      onPress={handlePickAvatar}
                      disabled={avatarBusy}
                      accessibilityRole="button"
                      accessibilityLabel={t("profile.changePhoto")}
                      testID="avatar-pick"
                    >
                      {avatarUrl(profile) ? (
                        <Image
                          source={{ uri: avatarUrl(profile) as string }}
                          style={styles.avatar}
                          testID="profile-avatar"
                        />
                      ) : (
                        <View style={styles.avatarFallback} testID="profile-avatar-fallback">
                          <Text style={styles.avatarInitial}>
                            {profile.display_name.trim().charAt(0).toUpperCase() || "?"}
                          </Text>
                        </View>
                      )}
                    </TouchableOpacity>
                    <View style={styles.profileIdentity}>
                      {editNameMode ? (
                        <View style={styles.profileNameRow}>
                          <TextInput
                            style={styles.profileNameInput}
                            testID="profile-inline-name"
                            accessibilityLabel="display-name"
                            value={editName}
                            onChangeText={setEditName}
                            autoCapitalize="none"
                            autoFocus
                          />
                          <TouchableOpacity
                            style={styles.profileSaveChip}
                            testID="edit-save"
                            accessibilityLabel="profile-save"
                            onPress={handleSaveDisplayName}
                            disabled={editBusy || !editName.trim()}
                          >
                            <Text style={styles.profileSaveChipText}>
                              {editBusy ? t("auth.saving") : t("profile.saveName")}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={styles.profileEditCancel}
                            testID="edit-cancel"
                            onPress={() => {
                              setEditNameMode(false);
                              setEditError(null);
                              setEditSuccess(null);
                            }}
                            disabled={editBusy}
                          >
                            <Text style={styles.profileEditCancelText}>{t("profile.cancel")}</Text>
                          </TouchableOpacity>
                        </View>
                      ) : (
                        <View style={styles.profileNameRow}>
                          <Text style={styles.profileName} testID="profile-displayname">
                            {profile.display_name}
                          </Text>
                          {stats ? (
                            <Text style={styles.profileNameCount} testID="profile-name-count">
                              ({stats.collected})
                            </Text>
                          ) : null}
                          <TouchableOpacity
                            style={styles.profileEditButton}
                            onPress={() => {
                              setEditName(profile.display_name);
                              setEditError(null);
                              setEditSuccess(null);
                              setEditNameMode(true);
                            }}
                            disabled={editBusy}
                            accessibilityRole="button"
                            accessibilityLabel={t("profile.editName")}
                            testID="profile-name-edit"
                          >
                            <Text style={styles.profileEditIcon}>✎</Text>
                          </TouchableOpacity>
                        </View>
                      )}
                      <Text style={styles.profileEmail} testID="profile-email">
                        {profile.email}
                      </Text>
                      {avatarError ? (
                        <Text style={styles.errorText} testID="avatar-error">
                          {avatarError}
                        </Text>
                      ) : null}
                      {editError ? (
                        <Text style={styles.errorText} testID="edit-error">
                          {editError}
                        </Text>
                      ) : null}
                      {editSuccess ? (
                        <Text style={styles.statsText} testID="edit-success">
                          {editSuccess}
                        </Text>
                      ) : null}
                      {avatarUrl(profile) ? (
                        <TouchableOpacity
                          onPress={handleRemoveAvatar}
                          disabled={avatarBusy}
                          accessibilityRole="button"
                          testID="avatar-remove"
                        >
                          <Text style={styles.profileRemoveLink}>
                            {t("profile.removePhotoShort")}
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}
            {statsLoading && !stats ? (
              <View style={styles.statsBox} testID="stats-loading">
                <Text style={styles.statsText}>{t("profile.loadingStats")}</Text>
              </View>
            ) : statsUnauthorized ? (
              <View style={styles.statsBox} testID="login-hint">
                <Text style={styles.statsText}>{t("auth.loginHint")}</Text>
                <Text style={styles.statsText}>
                  {t("profile.onThisMap", {
                    loaded: filteredPois.length,
                    collected: collectedCount,
                  })}
                </Text>
                <TextInput
                  style={styles.input}
                  testID="login-email"
                  value={email}
                  onChangeText={setEmail}
                  placeholder={t("auth.email")}
                  autoCapitalize="none"
                  keyboardType="email-address"
                />
                <TextInput
                  style={styles.input}
                  testID="login-password"
                  value={password}
                  onChangeText={setPassword}
                  placeholder={t("auth.password")}
                  secureTextEntry
                />
                <TouchableOpacity
                  style={styles.loginButton}
                  testID="login-submit"
                  onPress={handleLogin}
                  disabled={loginBusy}
                >
                  <Text style={styles.loginButtonText}>
                    {loginBusy ? t("auth.loggingIn") : t("auth.loginAction")}
                  </Text>
                </TouchableOpacity>
                {loginError ? (
                  <Text style={styles.errorText} testID="login-error">
                    {loginError}
                  </Text>
                ) : null}
                {registrationMode === "open" || registrationMode === "invite" ? (
                  <View style={styles.registerBox} testID="register-form">
                    <Text style={styles.registerTitle}>{t("auth.registerTitle")}</Text>
                    <Text style={styles.statsText} testID="register-hint">
                      {t("auth.registerHint")}
                    </Text>
                    <TextInput
                      style={styles.input}
                      testID="register-email"
                      value={registerEmail}
                      onChangeText={setRegisterEmail}
                      placeholder={t("auth.email")}
                      autoCapitalize="none"
                      keyboardType="email-address"
                    />
                    <TextInput
                      style={styles.input}
                      testID="register-password"
                      value={registerPassword}
                      onChangeText={setRegisterPassword}
                      placeholder={t("auth.password")}
                      secureTextEntry
                    />
                    <TextInput
                      style={styles.input}
                      testID="register-displayname"
                      accessibilityLabel="display-name"
                      value={registerDisplayName}
                      onChangeText={setRegisterDisplayName}
                      placeholder={t("auth.displayName")}
                    />
                    {registrationMode === "invite" ? (
                      <>
                        <Text style={styles.statsText} testID="register-invite-hint">
                          {t("auth.inviteCodeHint")}
                        </Text>
                        <TextInput
                          style={styles.input}
                          testID="register-invite-code"
                          value={registerInviteCode}
                          onChangeText={setRegisterInviteCode}
                          placeholder={t("auth.inviteCode")}
                          autoCapitalize="none"
                          autoCorrect={false}
                        />
                      </>
                    ) : null}
                    <TouchableOpacity
                      style={styles.loginButton}
                      testID="register-submit"
                      onPress={handleRegister}
                      disabled={registerBusy}
                    >
                      <Text style={styles.loginButtonText}>
                        {registerBusy ? t("auth.registering") : t("auth.register")}
                      </Text>
                    </TouchableOpacity>
                    {registerError ? (
                      <Text style={styles.errorText} testID="register-error">
                        {registerError}
                      </Text>
                    ) : null}
                  </View>
                ) : registrationModeError ? (
                  <View style={styles.registerBox} testID="register-config-error">
                    <Text style={styles.statsText}>{t("register.configFailed")}</Text>
                    <TouchableOpacity
                      style={styles.loginButton}
                      testID="register-config-retry"
                      onPress={() => setConfigRefresh((n) => n + 1)}
                      disabled={registrationModeLoading}
                    >
                      <Text style={styles.loginButtonText}>
                        {registrationModeLoading
                          ? t("auth.configRetrying")
                          : t("auth.configRetry")}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </View>
            ) : statsError && !stats ? (
              <View style={styles.statsBox} testID="stats-error">
                <Text style={styles.statsText}>
                  {t("profile.statsFailed", { message: statsError })}
                </Text>
                <Text style={styles.statsText}>
                  {t("profile.onThisMap", {
                    loaded: filteredPois.length,
                    collected: collectedCount,
                  })}
                </Text>
              </View>
            ) : stats ? (
              <>
<View style={styles.statsBox} testID="stats-card">
                  <Text style={styles.statsText} testID="stats-total">
                    {t("profile.collectedTotal", {
                      collected: stats.collected,
                      total: stats.total_pois,
                    })}
                  </Text>
                  <Text style={styles.statsText} testID="stats-completion">
                    {t("profile.completion", { pct: stats.completion_pct })}
                  </Text>
                  {stats.by_category.map((c) => (
                    <Text key={c.slug} style={styles.statsText} testID={`stat-${c.slug}`}>
                      {(locale === "en" && c.name_en ? c.name_en : c.name)}: {c.collected} /{" "}
                      {c.total} ({c.completion_pct}%)
                    </Text>
                  ))}
                  <Text style={styles.statsText} testID="stats-local">
                    {t("profile.onThisMap", {
                      loaded: filteredPois.length,
                      collected: collectedCount,
                    })}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.loginButton}
                  testID="logout-button"
                  onPress={handleLogout}
                >
                  <Text style={styles.loginButtonText}>{t("nav.logout")}</Text>
                </TouchableOpacity>
              </>
            ) : (
              <View style={styles.statsBox} testID="stats-loading">
                <Text style={styles.statsText}>{t("profile.loadingStats")}</Text>
              </View>
            )}
            {!visitsUnauthorized ? (
              <>
                <View style={styles.statsBox} testID="profile-points-card">
                  <Text style={styles.statsText}>{t("profile.points")}</Text>
                  <Text style={styles.statsText}>{t("profile.pointsHint")}</Text>
                  {pointsLoading && !myLeaderboard ? (
                    <Text style={styles.statsText} testID="points-loading">
                      {t("profile.loadingStats")}
                    </Text>
                  ) : null}
                  {pointsError ? (
                    <Text style={styles.errorText} testID="points-error">
                      {t("profile.pointsFailed", { message: pointsError })}
                    </Text>
                  ) : null}
                  {myLeaderboard ? (
                    <>
                      <Text style={styles.statsText} testID="profile-points">
                        {t("profile.points")}: {myLeaderboard.points}
                      </Text>
                      <Text style={styles.statsText} testID="profile-rank">
                        {t("profile.rank")}:{" "}
                        {myLeaderboard.rank ?? t("profile.unranked")}
                      </Text>
                      <Text style={styles.statsText} testID="profile-poi-count">
                        {t("profile.poiCount")}: {myLeaderboard.poi_count}
                      </Text>
                      <Text style={styles.statsText} testID="profile-first-finds">
                        {t("profile.firstFinds")}: {myLeaderboard.first_finds}
                      </Text>
                    </>
                  ) : null}
                </View>
                <View style={styles.statsBox} testID="profile-achievements-card">
                  <Text style={styles.statsText}>{t("achievements.title")}</Text>
                  <Text style={styles.statsText}>{t("achievements.hint")}</Text>
                  {achievementsLoading && !achievements ? (
                    <Text style={styles.statsText} testID="achievements-loading">
                      {t("common.loading")}
                    </Text>
                  ) : null}
                  {achievementsError ? (
                    <Text style={styles.errorText} testID="achievements-error">
                      {t("achievements.loadFailed")}
                    </Text>
                  ) : null}
                  {achievements ? (
                    <>
                      <Text style={styles.statsText} testID="achievements-summary">
                        {t("achievements.summary", {
                          earned: achievements.summary.total_earned,
                          rivers: achievements.summary.rivers_completed,
                          total: achievements.summary.rivers_total,
                        })}
                      </Text>
                      <Text style={styles.achievementsSubhead}>
                        {t("achievements.honors")}
                      </Text>
                      {honors.length === 0 ? (
                        <Text style={styles.statsText} testID="achievements-honors-empty">
                          {t("achievements.emptyHonors")}
                        </Text>
                      ) : (
                        honors.map((badge) => (
                          <View
                            key={badge.key}
                            style={styles.achievementHonorRow}
                            testID={`achievement-${badge.key}`}
                          >
                            <SvgUri
                              uri={assetUrl(badge.image_url)}
                              width={54}
                              height={54}
                              style={styles.achievementHonorImg}
                            />
                            <View style={styles.achievementHonorBody}>
                              <Text style={styles.achievementName}>
                                {achievementTitle(badge)}
                              </Text>
                              <Text style={styles.statsText}>
                                {achievementDetail(badge)}
                              </Text>
                            </View>
                          </View>
                        ))
                      )}
                      <Text style={styles.achievementsSubhead}>
                        {t("achievements.activity")}
                      </Text>
                      {visibleActivities.length === 0 ? (
                        <Text style={styles.statsText} testID="achievements-activity-empty">
                          {t("achievements.emptyActivity")}
                        </Text>
                      ) : (
                        <View style={styles.achievementsGrid}>
                          {visibleActivities.map((activity) => {
                            const name =
                              locale === "cs" ? activity.name : activity.name_en;
                            const description =
                              locale === "cs"
                                ? activity.description
                                : activity.description_en;
                            const pct =
                              activity.target > 0
                                ? Math.min(
                                    100,
                                    Math.round((activity.value / activity.target) * 100),
                                  )
                                : 0;
                            return (
                              <View
                                key={activity.key}
                                style={[
                                  styles.achievementCard,
                                  activity.earned && styles.achievementCardEarned,
                                ]}
                                testID={`achievement-activity-${activity.key}`}
                              >
                                <SvgUri
                                  uri={assetUrl(activity.image_url)}
                                  width={76}
                                  height={76}
                                  style={[
                                    styles.achievementRiverImg,
                                    !activity.earned && styles.achievementRiverImgLocked,
                                  ]}
                                />
                                <Text style={styles.achievementName}>{name}</Text>
                                {description ? (
                                  <Text style={styles.achievementLandmark}>
                                    {description}
                                  </Text>
                                ) : null}
                                <View style={styles.achievementProgress}>
                                  <View
                                    style={[
                                      styles.achievementProgressFill,
                                      { width: `${pct}%` },
                                    ]}
                                  />
                                </View>
                                <Text style={styles.achievementProgressText}>
                                  {activityProgressLabel(activity)}
                                </Text>
                                <Text style={styles.achievementPercentText}>
                                  {achievementPercentLabel(
                                    activity.earned_pct,
                                    activity.earned,
                                  )}
                                </Text>
                              </View>
                            );
                          })}
                        </View>
                      )}
                      {hiddenActivityCount > 0 ? (
                        <TouchableOpacity
                          style={styles.achievementsToggle}
                          onPress={() => setShowAllActivity((value) => !value)}
                          testID="achievements-show-more-activity"
                        >
                          <Text style={styles.achievementsToggleText}>
                            {showAllActivity
                              ? t("achievements.showLess")
                              : activeActivities.length === 0
                                ? t("achievements.showAll", { count: allActivities.length })
                                : t("achievements.showMore", {
                                    count: hiddenActivityCount,
                                  })}
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                      <Text style={styles.achievementsSubhead}>
                        {t("achievements.rivers")}
                      </Text>
                      {visibleRivers.length === 0 ? (
                        <Text style={styles.statsText} testID="achievements-rivers-empty">
                          {t("achievements.emptyRivers")}
                        </Text>
                      ) : (
                        <View style={styles.achievementsGrid}>
                          {visibleRivers.map((river) => {
                            const name = locale === "cs" ? river.name : river.name_en;
                            const landmark =
                              locale === "cs" ? river.landmark : river.landmark_en;
                            const pct =
                              river.total > 0
                                ? Math.min(
                                    100,
                                    Math.round((river.collected / river.total) * 100),
                                  )
                                : 0;
                            return (
                              <View
                                key={river.key}
                                style={[
                                  styles.achievementCard,
                                  river.earned && styles.achievementCardEarned,
                                ]}
                                testID={`achievement-river-${river.key}`}
                              >
                                <SvgUri
                                  uri={assetUrl(river.image_url)}
                                  width={76}
                                  height={76}
                                  style={[
                                    styles.achievementRiverImg,
                                    !river.earned && styles.achievementRiverImgLocked,
                                  ]}
                                />
                                <Text style={styles.achievementName}>{name}</Text>
                                <Text style={styles.achievementLandmark}>{landmark}</Text>
                                <View style={styles.achievementProgress}>
                                  <View
                                    style={[
                                      styles.achievementProgressFill,
                                      { width: `${pct}%` },
                                    ]}
                                  />
                                </View>
                                <Text style={styles.achievementProgressText}>
                                  {river.earned
                                    ? t("achievements.completed")
                                    : t("achievements.progress", {
                                        collected: river.collected,
                                        total: river.total,
                                      })}
                                </Text>
                                <Text style={styles.achievementPercentText}>
                                  {achievementPercentLabel(river.earned_pct, river.earned)}
                                </Text>
                              </View>
                            );
                          })}
                        </View>
                      )}
                      {hiddenRiverCount > 0 ? (
                        <TouchableOpacity
                          style={styles.achievementsToggle}
                          onPress={() => setShowAllRivers((value) => !value)}
                          testID="achievements-show-more-rivers"
                        >
                          <Text style={styles.achievementsToggleText}>
                            {showAllRivers
                              ? t("achievements.showLess")
                              : activeRivers.length === 0
                                ? t("achievements.showAll", { count: allRivers.length })
                                : t("achievements.showMore", { count: hiddenRiverCount })}
                          </Text>
                        </TouchableOpacity>
                      ) : null}
                    </>
                  ) : null}
                </View>
                <View style={styles.statsBox} testID="leaderboard-top">
                  <Text style={styles.statsText}>{t("profile.leaderboardTop")}</Text>
                  {boardError ? (
                    <Text style={styles.errorText} testID="leaderboard-error">
                      {t("leaderboard.loadFailed", { message: boardError })}
                    </Text>
                  ) : boardLoading && leaderboard.length === 0 ? (
                    <Text style={styles.statsText} testID="leaderboard-loading">
                      {t("common.loading")}
                    </Text>
                  ) : leaderboard.length === 0 ? (
                    <Text style={styles.statsText} testID="leaderboard-empty">
                      {t("leaderboard.empty")}
                    </Text>
                  ) : (
                    leaderboard.map((item) => {
                      const isMe = myUserId != null && item.user_id === myUserId;
                      return (
                        <View
                          key={item.user_id}
                          testID={`leaderboard-row-${item.user_id}`}
                          accessibilityLabel={isMe ? "leaderboard-row--me" : undefined}
                          style={[styles.leaderboardRow, isMe && styles.leaderboardRowMe]}
                        >
                          <Text style={styles.statsText}>
                            {item.rank ?? "-"}. {item.display_name}
                            {isMe ? ` (${t("profile.you")})` : ""}
                          </Text>
                          <Text style={styles.statsText}>
                            {t("leaderboard.pointsValue", { points: item.points })}
                          </Text>
                        </View>
                      );
                    })
                  )}
                </View>
              </>
            ) : null}
            <View style={styles.statsBox} testID="history-section">
              <Text style={styles.statsText}>{t("profile.historySimple")}</Text>
              {visitsUnauthorized ? (
                <Text style={styles.statsText} testID="history-login-hint">
                  {t("profile.loginForHistory")}
                </Text>
              ) : (
                <>
                  <Text style={styles.statsText} testID="history-count">
                    {t("profile.historyCount", { count: visitHistory.length })}
                  </Text>
                  {visitHistory.length === 0 ? (
                    <Text style={styles.statsText} testID="history-empty">
                      {t("profile.historyEmptyShort")}
                    </Text>
                  ) : (
                    visitHistory.map((entry) => (
                      <View
                        key={`${entry.poiId}-${entry.visit.id}`}
                        testID={`history-row-${entry.poiId}`}
                      >
                        <Text style={styles.statsText}>{entry.name}</Text>
                        <Text style={styles.statsText}>
                          {entry.visitedAt
                            ? t("profile.visited", { date: entry.visitedAt })
                            : t("profile.visitedUnknown")}
                          {entry.distanceM != null
                            ? ` - ${t("map.away", { distance: formatDistance(entry.distanceM, units) })}`
                            : ""}
                        </Text>
                        {confirmUndoId !== entry.visit.id ? (
                          <TouchableOpacity
                            style={styles.loginButton}
                            testID={`undo-${entry.visit.id}`}
                            accessibilityLabel={`history-undo-${entry.visit.id}`}
                            onPress={() => handleUndoVisit(entry.visit.id)}
                            disabled={undoBusyId === entry.visit.id}
                          >
                            <Text style={styles.loginButtonText}>{t("profile.undo")}</Text>
                          </TouchableOpacity>
                        ) : (
                          <View testID={`undo-confirm-step-${entry.visit.id}`}>
                            <Text
                              style={styles.statsText}
                              testID={`undo-confirm-text-${entry.visit.id}`}
                            >
                              {t("profile.undoConfirmText")}
                            </Text>
                            <TouchableOpacity
                              style={styles.loginButton}
                              testID={`undo-confirm-${entry.visit.id}`}
                              accessibilityLabel="confirm-undo"
                              onPress={() => handleUndoVisit(entry.visit.id)}
                              disabled={undoBusyId === entry.visit.id}
                            >
                              <Text style={styles.loginButtonText}>
                                {undoBusyId === entry.visit.id
                                  ? t("profile.undoing")
                                  : t("profile.confirmUndo")}
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.loginButton}
                              testID={`undo-cancel-${entry.visit.id}`}
                              accessibilityLabel={`history-undo-cancel-${entry.visit.id}`}
                              onPress={() => handleCancelUndo(entry.visit.id)}
                            >
                              <Text style={styles.loginButtonText}>{t("profile.cancel")}</Text>
                            </TouchableOpacity>
                          </View>
                        )}
                        {undoErrors[entry.visit.id] ? (
                          <Text
                            style={styles.errorText}
                            testID={`undo-error-${entry.visit.id}`}
                            accessibilityLabel={`history-undo-error-${entry.visit.id}`}
                          >
                            {undoErrors[entry.visit.id]}
                          </Text>
                        ) : null}
                      </View>
                    ))
                  )}
                </>
              )}
            </View>
            {profile ? (
              <>
                <View style={styles.dangerZone} testID="profile-danger-zone">
                  <TouchableOpacity
                    style={styles.dangerLink}
                    testID="delete-account"
                    accessibilityLabel="profile-delete"
                    accessibilityRole="button"
                    onPress={() => setConfirmDelete(true)}
                  >
                    <Text style={styles.dangerLinkText}>{t("profile.deleteAccount")}</Text>
                  </TouchableOpacity>
                </View>
                <Modal
                  visible={confirmDelete}
                  transparent
                  animationType="fade"
                  onRequestClose={() => {
                    if (!deleteBusy) handleCancelDelete();
                  }}
                  testID="delete-confirm-modal"
                >
              <View style={styles.modalBackdrop}>
                <View style={styles.modalCard}>
                  <Text style={styles.modalTitle}>{t("profile.deleteModalTitle")}</Text>
                  <Text style={styles.modalBody}>{t("profile.deleteModalBody")}</Text>
                  {deleteError ? (
                    <Text style={styles.errorText} testID="delete-error">
                      {deleteError}
                    </Text>
                  ) : null}
                  <View style={styles.modalActions}>
                    <TouchableOpacity
                      style={styles.modalCancel}
                      testID="delete-cancel"
                      onPress={handleCancelDelete}
                      disabled={deleteBusy}
                    >
                      <Text style={styles.modalCancelText}>{t("profile.cancel")}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.dangerConfirm}
                      testID="delete-confirm"
                      accessibilityLabel="confirm-delete"
                      onPress={handleDeleteAccount}
                      disabled={deleteBusy}
                    >
                      <Text style={styles.dangerConfirmText}>
                        {deleteBusy ? t("profile.deleting") : t("profile.deleteAccount")}
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
                </Modal>
              </>
            ) : null}
          </ScrollView>
        )}
      </View>

      <View style={styles.tabs} testID="bottom-tabs">
        <TouchableOpacity
          style={[styles.tab, activeTab === "map" && styles.tabActive]}
          onPress={() => setActiveTab("map")}
          accessibilityRole="button"
          testID="tab-map"
        >
          <Text style={[styles.tabText, activeTab === "map" && styles.tabTextActive]}>
            {t("nav.map")}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, activeTab === "list" && styles.tabActive]}
          onPress={() => setActiveTab("list")}
          accessibilityRole="button"
          testID="tab-list"
        >
          <Text style={[styles.tabText, activeTab === "list" && styles.tabTextActive]}>
            {t("nav.list")}
          </Text>
        </TouchableOpacity>
      </View>

      <Modal
        visible={filtersOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setFiltersOpen(false)}
      >
        <View style={styles.sheetBackdrop}>
          <TouchableOpacity
            style={styles.sheetDismiss}
            onPress={() => setFiltersOpen(false)}
            accessibilityRole="button"
          />
          <View style={styles.sheet} testID="filter-sheet">
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>{t("filter.title")}</Text>
              <TouchableOpacity onPress={handleClearFilters} testID="filter-clear">
                <Text style={styles.sheetAction}>{t("filter.clear")}</Text>
              </TouchableOpacity>
            </View>
            <TextInput
              style={styles.searchInput}
              testID="search-input"
              accessibilityLabel="filter-search"
              value={search}
              onChangeText={handleSearchChange}
              placeholder={t("filter.searchPlaceholder")}
              autoCapitalize="none"
              autoCorrect={false}
              clearButtonMode="while-editing"
            />
            <Text style={styles.sheetLabel}>{t("filter.category")}</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.sheetChips}
            >
              <TouchableOpacity
                style={[styles.filterChip, activeCategory === null && styles.filterChipActive]}
                onPress={() => handleCategoryChange(null)}
                accessibilityRole="button"
                testID="filter-category-all"
              >
                <Text
                  style={[
                    styles.filterChipText,
                    activeCategory === null && styles.filterChipTextActive,
                  ]}
                >
                  {t("filter.all")}
                </Text>
              </TouchableOpacity>
              {categories.map((category) => {
                const active = activeCategory === category.slug;
                return (
                  <TouchableOpacity
                    key={category.slug}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                    onPress={() =>
                      handleCategoryChange(active ? null : category.slug)
                    }
                    accessibilityRole="button"
                    testID={`filter-category-${category.slug}`}
                  >
                    <Text
                      style={[
                        styles.filterChipText,
                        active && styles.filterChipTextActive,
                      ]}
                    >
                      {locale === "en" && category.name_en
                        ? category.name_en
                        : category.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <Text style={styles.sheetLabel}>{t("filter.collectedGroup")}</Text>
            <View style={styles.filterRow}>
              <View style={styles.filterChips} accessibilityLabel="Collected">
                <TouchableOpacity
                  style={[
                    styles.filterChip,
                    collectedFilter === "all" && styles.filterChipActive,
                  ]}
                  onPress={() => handleCollectedFilterChange("all")}
                  accessibilityRole="button"
                  testID="filter-all"
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      collectedFilter === "all" && styles.filterChipTextActive,
                    ]}
                  >
                    {t("filter.all")}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.filterChip,
                    collectedFilter === "collected" && styles.filterChipActive,
                  ]}
                  onPress={() => handleCollectedFilterChange("collected")}
                  accessibilityRole="button"
                  accessibilityLabel="Collected"
                  testID="filter-collected"
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      collectedFilter === "collected" && styles.filterChipTextActive,
                    ]}
                  >
                    {t("filter.collected")}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.filterChip,
                    collectedFilter === "not_collected" && styles.filterChipActive,
                  ]}
                  onPress={() => handleCollectedFilterChange("not_collected")}
                  accessibilityRole="button"
                  accessibilityLabel="Not collected"
                  testID="filter-not-collected"
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      collectedFilter === "not_collected" && styles.filterChipTextActive,
                    ]}
                  >
                    {t("filter.notCollected")}
                  </Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.filterCount} testID="filter-count">
                {filteredPois.length} / {pois.length}
              </Text>
            </View>
            {visitsUnauthorized && collectedFilter !== "all" && (
              <Text style={styles.filterHint} testID="filter-hint">
                {t("filter.loginHint")}
              </Text>
            )}
            <TouchableOpacity
              style={styles.sheetDone}
              onPress={() => setFiltersOpen(false)}
              accessibilityRole="button"
              testID="filter-done"
            >
              <Text style={styles.sheetDoneText}>{t("filter.done")}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={settingsOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setSettingsOpen(false)}
      >
        <View style={styles.sheetBackdrop}>
          <TouchableOpacity
            style={styles.sheetDismiss}
            onPress={() => setSettingsOpen(false)}
            accessibilityRole="button"
          />
          <View style={styles.sheet} testID="settings-sheet">
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>{t("settings.title")}</Text>
            </View>
            <Text style={styles.sheetLabel}>{t("settings.language")}</Text>
            <View style={styles.segmentRow} testID="lang-toggle">
              <TouchableOpacity
                style={[
                  styles.segmentButton,
                  locale === "cs" && styles.segmentButtonActive,
                ]}
                onPress={() => setLocale("cs")}
                accessibilityRole="button"
                testID="lang-cs"
              >
                <Text
                  style={[
                    styles.segmentText,
                    locale === "cs" && styles.segmentTextActive,
                  ]}
                >
                  CS
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.segmentButton,
                  locale === "en" && styles.segmentButtonActive,
                ]}
                onPress={() => setLocale("en")}
                accessibilityRole="button"
                testID="lang-en"
              >
                <Text
                  style={[
                    styles.segmentText,
                    locale === "en" && styles.segmentTextActive,
                  ]}
                >
                  EN
                </Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.sheetLabel}>{t("settings.units")}</Text>
            <View style={styles.segmentRow} testID="units-toggle">
              <TouchableOpacity
                style={[
                  styles.segmentButton,
                  units === "metric" && styles.segmentButtonActive,
                ]}
                onPress={() => setUnits("metric")}
                accessibilityRole="button"
                testID="units-metric"
              >
                <Text
                  style={[
                    styles.segmentText,
                    units === "metric" && styles.segmentTextActive,
                  ]}
                >
                  {t("settings.metric")}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.segmentButton,
                  units === "imperial" && styles.segmentButtonActive,
                ]}
                onPress={() => setUnits("imperial")}
                accessibilityRole="button"
                testID="units-imperial"
              >
                <Text
                  style={[
                    styles.segmentText,
                    units === "imperial" && styles.segmentTextActive,
                  ]}
                >
                  {t("settings.imperial")}
                </Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.sheetLabel}>{t("settings.preferences")}</Text>
            <View style={styles.prefRow}>
              <Text style={styles.sheetRowText}>{t("settings.showTips")}</Text>
              <Switch
                value={showTipsOnStartup}
                onValueChange={(enabled) => void handleSetShowTips(enabled)}
                disabled={tipsPrefSaving}
                testID="settings-show-tips"
              />
            </View>
            {tipsPrefError ? (
              <Text style={styles.errorText} testID="settings-preference-error">
                {tipsPrefError}
              </Text>
            ) : null}
            <TouchableOpacity
              style={styles.sheetRow}
              onPress={() => {
                setSettingsOpen(false);
                setChangelogOpen(true);
              }}
              accessibilityRole="button"
              testID="settings-changelog"
            >
              <Text style={styles.sheetRowText}>{t("settings.changelog")}</Text>
              <Text style={styles.sheetChevron}>{">"}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.sheetRow}
              onPress={() => {
                setSettingsOpen(false);
                setActiveTab("profile");
              }}
              accessibilityRole="button"
              testID="settings-profile"
            >
              <Text style={styles.sheetRowText}>{t("settings.profile")}</Text>
              <Text style={styles.sheetChevron}>{">"}</Text>
            </TouchableOpacity>
            <Text style={styles.sheetNote} testID="settings-version">
              {t("settings.version")} 0.1.0
            </Text>
            <Text style={styles.sheetNote}>{t("settings.attribution")}</Text>
            <TouchableOpacity
              style={styles.sheetDone}
              onPress={() => setSettingsOpen(false)}
              accessibilityRole="button"
              testID="settings-done"
            >
              <Text style={styles.sheetDoneText}>{t("filter.done")}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      <ChangelogModal
        visible={changelogOpen}
        onClose={() => {
          setChangelogOpen(false);
          setSettingsOpen(true);
        }}
        locale={locale}
      />
      <PermissionsDialog
        visible={permissions.dialogOpen}
        statuses={permissions.statuses}
        focused={permissions.focused}
        locale={locale}
        onRequest={(id) => void permissions.requestPermission(id)}
        onOpenSettings={() => void permissions.openSettings()}
        onClose={() => void handlePermissionsClose()}
      />
      <StartupTipsModal
        visible={tipsOpen}
        onClose={() => setTipsOpen(false)}
        showOnStartup={showTipsOnStartup}
        saving={tipsPrefSaving}
        onChangeShowOnStartup={(enabled) => {
          void handleSetShowTips(enabled);
        }}
        locale={locale}
      />
      {error && activeTab === "map" && (
        <View
          style={styles.loadErrorOverlay}
          pointerEvents="none"
          testID="load-error-overlay"
        >
          <Text style={styles.loadError} testID="load-error" numberOfLines={2}>
            {t("map.loadFailed")}
          </Text>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#fff" },
  content: { flex: 1 },
  loadErrorOverlay: {
    position: "absolute",
    top: 12,
    left: 68,
    right: 68,
    zIndex: 20,
    alignItems: "center",
  },
  loadError: {
    color: "#b91c1c",
    backgroundColor: "rgba(254,242,242,0.96)",
    borderColor: "rgba(185,28,28,0.28)",
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 12,
    lineHeight: 15,
    textAlign: "center",
    elevation: 3,
    shadowColor: "#000",
    shadowOpacity: 0.15,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  zoomHintOverlay: {
    position: "absolute",
    top: 8,
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 5,
  },
  zoomHintBubble: {
    backgroundColor: "rgba(255,255,255,0.95)",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  zoomHintText: { color: "#334155", fontSize: 12 },
  mapControl: {
    position: "absolute",
    top: 12,
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    elevation: 3,
    zIndex: 10,
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  mapControlLeft: { left: 12 },
  mapControlRight: { right: 12 },
  filterDot: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#dc2626",
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.35)",
    justifyContent: "flex-end",
  },
  sheetDismiss: { flex: 1 },
  sheet: {
    backgroundColor: "#fff",
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 28,
    maxHeight: "85%",
  },
  sheetHandle: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#cbd5e1",
    marginBottom: 10,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  sheetTitle: { fontSize: 18, fontWeight: "700", color: "#0f172a" },
  sheetAction: { color: "#1e40af", fontWeight: "600", fontSize: 13 },
  sheetLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: "#64748b",
    marginTop: 14,
    marginBottom: 6,
    textTransform: "uppercase",
  },
  sheetChips: { paddingRight: 12 },
  sheetDone: {
    marginTop: 18,
    backgroundColor: "#1e40af",
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: "center",
  },
  sheetDoneText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  sheetRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    marginTop: 10,
  },
  sheetRowText: { fontSize: 15, color: "#0f172a" },
  sheetChevron: { color: "#94a3b8", fontSize: 18 },
  sheetNote: { fontSize: 11, color: "#94a3b8", marginTop: 12 },
  segmentRow: { flexDirection: "row", marginTop: 2 },
  segmentButton: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: "#f1f5f9",
    marginRight: 6,
  },
  segmentButtonActive: { backgroundColor: "#1e40af" },
  segmentText: { color: "#334155", fontSize: 14, fontWeight: "600" },
  segmentTextActive: { color: "#fff" },
  searchInput: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc",
    fontSize: 14,
    color: "#0f172a",
  },
  filterRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 8,
  },
  langRow: { flexDirection: "row", alignItems: "center", marginTop: 8 },
  filterChips: { flexDirection: "row", flex: 1 },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: "#f1f5f9",
    marginRight: 6,
  },
  filterChipActive: { backgroundColor: "#1e40af" },
  filterChipText: { color: "#334155", fontSize: 12 },
  filterChipTextActive: { color: "#fff", fontWeight: "600" },
  filterCount: { fontSize: 12, color: "#64748b", marginLeft: 8 },
  filterHint: { fontSize: 12, color: "#64748b", marginTop: 6 },
  emptyBox: {
    padding: 16,
    borderRadius: 10,
    backgroundColor: "#f8fafc",
    alignItems: "center",
  },
  emptyText: { fontSize: 13, color: "#64748b", textAlign: "center" },
  tabs: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    backgroundColor: "#fff",
  },
  tab: { flex: 1, paddingVertical: 12, alignItems: "center" },
  tabActive: { backgroundColor: "#eff6ff" },
  tabText: { color: "#64748b", fontWeight: "500" },
  tabTextActive: { color: "#1e40af", fontWeight: "700" },
  listWrap: { flex: 1, padding: 12 },
  listHeader: { fontSize: 13, color: "#64748b", marginBottom: 8 },
  row: {
    padding: 12,
    borderRadius: 10,
    backgroundColor: "#f8fafc",
    marginBottom: 8,
  },
  rowCollected: { opacity: 0.6, backgroundColor: "#f0fdf4" },
  rowMain: { flex: 1 },
  rowName: { fontSize: 15, fontWeight: "600" },
  rowMeta: { fontSize: 12, color: "#64748b", marginTop: 2 },
  profileWrap: { flex: 1 },
  profileContent: { padding: 16, paddingBottom: 40 },
  profileBack: { color: "#1e40af", fontWeight: "600", marginBottom: 8 },
  profileHeader: { flexDirection: "row", alignItems: "flex-start", gap: 14 },
  profileIdentity: { flex: 1 },
  profileNameRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap" },
  profileName: { fontSize: 22, fontWeight: "700", color: "#0f172a" },
  profileNameCount: { fontSize: 16, color: "#64748b", marginLeft: 5, fontWeight: "600" },
  profileEditButton: { marginLeft: 8, padding: 4 },
  profileEditIcon: { fontSize: 18, color: "#1e40af" },
  profileEmail: { fontSize: 13, color: "#64748b", marginTop: 2 },
  profileRemoveLink: {
    fontSize: 12,
    color: "#64748b",
    marginTop: 8,
    textDecorationLine: "underline",
  },
  profileNameInput: {
    flex: 1,
    minWidth: 120,
    fontSize: 18,
    fontWeight: "600",
    color: "#0f172a",
    borderBottomWidth: 1,
    borderBottomColor: "#94a3b8",
    paddingVertical: 2,
    paddingHorizontal: 0,
  },
  profileSaveChip: {
    marginLeft: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: "#1e40af",
  },
  profileSaveChipText: { color: "#fff", fontSize: 12, fontWeight: "600" },
  profileEditCancel: { marginLeft: 8, paddingVertical: 4 },
  profileEditCancelText: { color: "#64748b", fontSize: 12, fontWeight: "600" },
  dangerZone: {
    marginTop: 24,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
    alignItems: "flex-start",
  },
  dangerLink: { paddingVertical: 4 },
  dangerLinkText: { color: "#b91c1c", fontSize: 13, fontWeight: "600" },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    justifyContent: "center",
    padding: 24,
  },
  modalCard: { backgroundColor: "#fff", borderRadius: 14, padding: 20 },
  modalTitle: { fontSize: 18, fontWeight: "700", color: "#0f172a" },
  modalBody: { fontSize: 14, color: "#334155", marginTop: 8, lineHeight: 20 },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 16,
  },
  modalCancel: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
    backgroundColor: "#f1f5f9",
  },
  modalCancelText: { color: "#334155", fontWeight: "600" },
  dangerConfirm: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
    backgroundColor: "#b91c1c",
  },
  dangerConfirmText: { color: "#fff", fontWeight: "700" },
  avatar: { width: 64, height: 64, borderRadius: 32, backgroundColor: "#e2e8f0" },
  avatarFallback: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: "#e2e8f0",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarInitial: { fontSize: 26, fontWeight: "700", color: "#475569" },
  statsBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: 10,
    backgroundColor: "#f8fafc",
  },
  statsText: { fontSize: 13, color: "#334155", marginTop: 2 },
  prefRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginTop: 8,
  },
  achievementsSubhead: {
    fontSize: 13,
    fontWeight: "700",
    color: "#0f172a",
    marginTop: 10,
  },
  achievementsToggle: {
    marginTop: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#fff",
    alignItems: "center",
  },
  achievementsToggleText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#1e40af",
  },
  achievementHonorRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 8,
    padding: 8,
    borderRadius: 8,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#e2e8f0",
  },
  achievementHonorImg: { width: 54, height: 54, borderRadius: 27 },
  achievementHonorBody: { flex: 1, marginLeft: 10 },
  achievementsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    marginTop: 4,
  },
  achievementCard: {
    width: "48%",
    alignItems: "center",
    padding: 8,
    marginTop: 8,
    borderRadius: 8,
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#e2e8f0",
  },
  achievementCardEarned: { borderColor: "#93c5fd", backgroundColor: "#eff6ff" },
  achievementRiverImg: { width: 76, height: 76, borderRadius: 38 },
  achievementRiverImgLocked: { opacity: 0.45 },
  achievementName: {
    fontSize: 13,
    fontWeight: "700",
    color: "#0f172a",
    marginTop: 4,
    textAlign: "center",
  },
  achievementLandmark: {
    fontSize: 11,
    color: "#64748b",
    textAlign: "center",
    marginTop: 2,
  },
  achievementProgress: {
    alignSelf: "stretch",
    height: 5,
    borderRadius: 3,
    backgroundColor: "#e2e8f0",
    marginTop: 6,
    overflow: "hidden",
  },
  achievementProgressFill: { height: "100%", backgroundColor: "#1e40af" },
  achievementProgressText: {
    fontSize: 11,
    color: "#64748b",
    fontWeight: "600",
    marginTop: 4,
  },
  achievementPercentText: {
    fontSize: 10,
    color: "#64748b",
    marginTop: 2,
    textAlign: "center",
  },
  leaderboardRow: {
    marginTop: 6,
    paddingVertical: 4,
    paddingHorizontal: 6,
    borderRadius: 6,
  },
  leaderboardRowMe: { backgroundColor: "#dbeafe" },
  input: {
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#fff",
    fontSize: 14,
    color: "#0f172a",
  },
  loginButton: {
    marginTop: 10,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: "#1e40af",
    alignItems: "center",
  },
  loginButtonText: { color: "#fff", fontWeight: "600", fontSize: 14 },
  errorText: { marginTop: 8, fontSize: 13, color: "#b91c1c" },
  registerBox: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
  },
  registerTitle: { fontSize: 15, fontWeight: "700", color: "#0f172a", marginTop: 4 },
});
