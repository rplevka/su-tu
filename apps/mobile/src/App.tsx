/**
 * Mobile shell per 9.3 + 9.2 + 11 + 13.2. Bottom tabs Map | List | Profile.
 * Map is primary with Collect flow. List shows same filtered POIs.
 * Profile shows login hint when logged out, live GET /me/stats when logged in.
 * Search plus collected-state filters are in-memory only on top of the
 * paged full load - no extra network request per keystroke.
 * Profile management alongside stats plus history: GET /me via fetchMe
 * (fetchProfile alias) showing display name plus email, PATCH /me with
 * display_name via patchMe (updateProfile alias) with edit-displayname plus
 * edit-save plus profile-save and edit-error, GET /me/export via fetchExport
 * (exportProfile alias) with export-btn plus profile-export surfacing
 * export-data plus export-result and export-error, DELETE /me via deleteMe
 * (deleteProfile alias) with delete-account plus profile-delete guarded by
 * confirmDelete plus delete-confirm plus delete-cancel and delete-error,
 * each with its own inline error display, local logout clears cached profile.
 * History undo: DELETE /visits/{id} via deleteVisit with per-row Undo plus
 * confirm-undo plus undo-error inline display, reloads visits plus stats on
 * success, keeps the row on 403 plus 404 plus 410 without clearing the list.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FlatList,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { haversineMeters, t as tr, type Locale } from "@su-tu/shared";
import MapScreen from "./screens/MapScreen";
import { useLocation } from "./hooks/useLocation";
import { getInitialLocale, loadStoredLocale, persistLocale } from "./lib/locale";
import {
  buildVisitHistory,
  filterPoisByCategory,
  filterPoisByCollected,
  filterPoisBySearch,
  sortPoisForList,
  type CollectedFilter,
} from "./lib/clustering";
import {
  deleteMe,
  deleteVisit,
  fetchAllPois,
  fetchAuthConfig,
  fetchCategories,
  fetchExport,
  fetchLeaderboard,
  fetchMe,
  fetchMyLeaderboard,
  fetchMyVisits,
  fetchStats,
  isBboxUsable,
  login,
  logout,
  patchMe,
  register,
  type Category,
  type LeaderboardItem,
  type MeResponse,
  type MyVisit,
  type PoiFeature,
  type RegistrationMode,
  type StatsResponse,
  type VisitSuccess,
} from "./lib/api";

type Tab = "map" | "list" | "profile";

export default function App() {
  const [locale, setLocaleState] = useState<Locale>(() => getInitialLocale());
  const t = useCallback(
    (key: Parameters<typeof tr>[1], params?: Record<string, string | number>) =>
      tr(locale, key, params),
    [locale],
  );
  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    void persistLocale(l);
  }, []);
  useEffect(() => {
    let cancelled = false;
    loadStoredLocale().then((stored) => {
      if (!cancelled && stored) setLocaleState(stored);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const [activeTab, setActiveTab] = useState<Tab>("map");
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [collectedFilter, setCollectedFilter] = useState<CollectedFilter>("all");
  const [visitsUnauthorized, setVisitsUnauthorized] = useState(true);
  const [bbox, setBbox] = useState<string | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [pois, setPois] = useState<PoiFeature[]>([]);
  const [visits, setVisits] = useState<MyVisit[]>([]);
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
  const [editError, setEditError] = useState<string | null>(null);
  const [editSuccess, setEditSuccess] = useState<string | null>(null);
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
    async function load() {
      setLoading(true);
      setError(null);
      try {
        // Keep the viewport bbox request when usable (<=2deg per 13.3) and
        // fall back to global loading otherwise, then page through
        // limit/offset/total until the full published dataset is in memory.
        const effectiveBbox = bbox && isBboxUsable(bbox) ? bbox : undefined;
        const data = await fetchAllPois({
          bbox: effectiveBbox,
          category: activeCategory ?? undefined,
          status: "published",
          limit: 100,
          offset: 0,
          pageSize: 100,
        });
        if (!cancelled) {
          setPois(data.features ?? []);
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Failed to load POIs");
          setPois([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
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
    loadPoints();
    loadBoard();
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
    // PATCH /me with display_name - inline edit-error stays on the form.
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
      setProfileError(null);
    } catch (e) {
      setEditError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setEditBusy(false);
    }
  }, [editName, editBusy, t]);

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

  const handleSearchChange = useCallback((value: string) => {
    // In-memory only - no extra network request per keystroke.
    setSearch(value);
  }, []);

  const handleCollectedFilterChange = useCallback((value: CollectedFilter) => {
    // In-memory only - no extra network request on selector change.
    setCollectedFilter(value);
    setSelected(null);
  }, []);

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

  // Current user id for highlighting the leaderboard row - the leaderboard
  // row is authoritative, the profile id is the fallback before it loads.
  const myUserId = myLeaderboard?.user_id ?? profile?.id ?? null;

  const visitHistory = useMemo(() => {
    // In-memory only - joins already fetched visits with the already loaded
    // POI set, no extra network request to render history. Names resolve
    // from the in-memory POI set first with a POI id fallback, ordered
    // newest-first by visited_at.
    return buildVisitHistory(visits, pois);
  }, [visits, pois]);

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
                ? ` - ${t("map.mAway", { count: Math.round(distance) })}`
                : ""}
            </Text>
          </View>
        </TouchableOpacity>
      );
    },
    [position, visitedIds, t],
  );

  return (
    <SafeAreaView style={styles.safe}>
      {(activeTab === "map" || activeTab === "list") && (
        <View style={styles.filterBar} testID="filter-bar">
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
          <View style={styles.langRow} testID="lang-toggle">
            <TouchableOpacity
              style={[styles.filterChip, locale === "cs" && styles.filterChipActive]}
              onPress={() => setLocale("cs")}
              accessibilityRole="button"
              testID="lang-cs"
            >
              <Text
                style={[
                  styles.filterChipText,
                  locale === "cs" && styles.filterChipTextActive,
                ]}
              >
                CS
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.filterChip, locale === "en" && styles.filterChipActive]}
              onPress={() => setLocale("en")}
              accessibilityRole="button"
              testID="lang-en"
            >
              <Text
                style={[
                  styles.filterChipText,
                  locale === "en" && styles.filterChipTextActive,
                ]}
              >
                EN
              </Text>
            </TouchableOpacity>
          </View>
          <View style={styles.filterRow}>
            <View style={styles.filterChips} accessibilityLabel="Collected">
              <TouchableOpacity
                style={[styles.filterChip, collectedFilter === "all" && styles.filterChipActive]}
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
        </View>
      )}
      <View style={styles.content}>
        {activeTab === "map" && (
          <MapScreen
            pois={filteredPois}
            categories={categories}
            activeCategory={activeCategory}
            onCategoryChange={handleCategoryChange}
            visitedIds={visitedIds}
            userLocation={position}
            selected={selected}
            onSelect={setSelected}
            onRegionChange={handleRegionChange}
            locating={locating}
            onLocate={locate}
            locationError={locationError}
            onCollected={handleCollected}
            locale={locale}
          />
        )}

        {activeTab === "list" && (
          <View style={styles.listWrap}>
            <Text style={styles.listHeader} testID="list-count">
              {loading
                ? t("map.loading")
                : t("map.places", { count: sortedPois.length })}
              {error ? ` - ${error}` : ""}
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
          <View style={styles.profileWrap} testID="profile-screen">
            <Text style={styles.profileTitle}>{t("profile.title")}</Text>
            <View style={styles.langRow} testID="lang-toggle-profile">
              <TouchableOpacity
                style={[styles.filterChip, locale === "cs" && styles.filterChipActive]}
                onPress={() => setLocale("cs")}
                testID="lang-cs-profile"
              >
                <Text style={styles.filterChipText}>CS</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.filterChip, locale === "en" && styles.filterChipActive]}
                onPress={() => setLocale("en")}
                testID="lang-en-profile"
              >
                <Text style={styles.filterChipText}>EN</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.profileText}>{t("auth.syncHint")}</Text>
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
                <View style={styles.statsBox} testID="profile-card">
                  <Text style={styles.statsText}>Profile info</Text>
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
                    <>
                      <Text style={styles.statsText} testID="profile-displayname">
                        {profile.display_name}
                      </Text>
                      <Text style={styles.statsText} testID="profile-email">
                        {profile.email}
                      </Text>
                    </>
                  ) : null}
                  <TextInput
                    style={styles.input}
                    testID="edit-displayname"
                    accessibilityLabel="display-name"
                    value={editName}
                    onChangeText={setEditName}
                    placeholder={t("auth.newDisplayName")}
                    autoCapitalize="none"
                  />
                  <TouchableOpacity
                    style={styles.loginButton}
                    testID="edit-save"
                    accessibilityLabel="profile-save"
                    onPress={handleSaveDisplayName}
                    disabled={editBusy}
                  >
                    <Text style={styles.loginButtonText}>
                      {editBusy ? t("auth.saving") : t("auth.saveName")}
                    </Text>
                  </TouchableOpacity>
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
                  <TouchableOpacity
                    style={styles.loginButton}
                    testID="export-btn"
                    accessibilityLabel="profile-export"
                    onPress={handleExportProfile}
                    disabled={exportBusy}
                  >
                    <Text style={styles.loginButtonText}>
                      {exportBusy ? t("profile.exporting") : t("profile.exportJson")}
                    </Text>
                  </TouchableOpacity>
                  {exportError ? (
                    <Text style={styles.errorText} testID="export-error">
                      {exportError}
                    </Text>
                  ) : null}
                  {exportJson ? (
                    <Text style={styles.statsText} testID="export-data" accessibilityLabel="export-result">
                      {exportJson}
                    </Text>
                  ) : null}
                  {!confirmDelete ? (
                    <TouchableOpacity
                      style={styles.loginButton}
                      testID="delete-account"
                      accessibilityLabel="profile-delete"
                      onPress={handleDeleteAccount}
                      disabled={deleteBusy}
                    >
                      <Text style={styles.loginButtonText}>{t("profile.deleteAccount")}</Text>
                    </TouchableOpacity>
                  ) : (
                    <View testID="delete-confirm-step">
                      <Text style={styles.statsText} testID="delete-confirm-text">
                        {t("profile.deleteConfirmText")}
                      </Text>
                      <TouchableOpacity
                        style={styles.loginButton}
                        testID="delete-confirm"
                        accessibilityLabel="confirm-delete"
                        onPress={handleDeleteAccount}
                        disabled={deleteBusy}
                      >
                        <Text style={styles.loginButtonText}>
                          {deleteBusy ? t("profile.deleting") : t("profile.confirmDelete")}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.loginButton}
                        testID="delete-cancel"
                        onPress={handleCancelDelete}
                      >
                        <Text style={styles.loginButtonText}>{t("profile.cancel")}</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                  {deleteError ? (
                    <Text style={styles.errorText} testID="delete-error">
                      {deleteError}
                    </Text>
                  ) : null}
                </View>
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
                            ? ` - ${t("map.mAway", { count: Math.round(entry.distanceM) })}`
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
          </View>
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
        <TouchableOpacity
          style={[styles.tab, activeTab === "profile" && styles.tabActive]}
          onPress={() => setActiveTab("profile")}
          accessibilityRole="button"
          testID="tab-profile"
        >
          <Text style={[styles.tabText, activeTab === "profile" && styles.tabTextActive]}>
            {t("nav.profile")}
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#fff" },
  content: { flex: 1 },
  filterBar: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 4,
    backgroundColor: "#fff",
    borderBottomWidth: 1,
    borderBottomColor: "#e2e8f0",
  },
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
  profileWrap: { flex: 1, padding: 16 },
  profileTitle: { fontSize: 20, fontWeight: "700" },
  profileText: { marginTop: 8, color: "#475569" },
  statsBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: 10,
    backgroundColor: "#f8fafc",
  },
  statsText: { fontSize: 13, color: "#334155", marginTop: 2 },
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
