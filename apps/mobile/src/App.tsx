/**
 * Mobile shell per 9.3 + 9.2 + 11 + 13.2. Bottom tabs Map | List | Profile.
 * Map is primary with Collect flow. List shows same filtered POIs.
 * Profile shows login hint when logged out, live GET /me/stats when logged in.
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
import { haversineMeters } from "@su-tu/shared";
import MapScreen from "./screens/MapScreen";
import { useLocation } from "./hooks/useLocation";
import {
  fetchAllPois,
  fetchCategories,
  fetchMyVisits,
  fetchStats,
  isBboxUsable,
  login,
  logout,
  type Category,
  type PoiFeature,
  type StatsResponse,
  type VisitSuccess,
} from "./lib/api";

type Tab = "map" | "list" | "profile";

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>("map");
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [bbox, setBbox] = useState<string | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [pois, setPois] = useState<PoiFeature[]>([]);
  const [visitedIds, setVisitedIds] = useState<Set<number>>(new Set());
  const [selected, setSelected] = useState<PoiFeature | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [statsUnauthorized, setStatsUnauthorized] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);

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
      .then((visits) => {
        if (!cancelled) setVisitedIds(new Set(visits.map((v) => v.poi_id)));
      })
      .catch(() => {
        if (!cancelled) setVisitedIds(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
    loadStats();
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  const handleLogin = useCallback(async () => {
    setLoginBusy(true);
    setLoginError(null);
    try {
      await login(email, password);
      const visits = await fetchMyVisits();
      setVisitedIds(new Set(visits.map((v) => v.poi_id)));
      const data = await fetchStats();
      setStats(data);
      setStatsUnauthorized(false);
      setStatsError(null);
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
      setVisitedIds(new Set());
      setStatsUnauthorized(true);
      setStatsError(null);
      setLoginError(null);
    }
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
  }, []);

  const filteredPois = useMemo(() => {
    if (!activeCategory) return pois;
    return pois.filter((p) => p.properties.category_slug === activeCategory);
  }, [pois, activeCategory]);

  const collectedCount = useMemo(() => {
    let n = 0;
    for (const p of filteredPois) {
      if (visitedIds.has(p.properties.id)) n += 1;
    }
    return n;
  }, [filteredPois, visitedIds]);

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
              {item.properties.category_slug} {collected ? "- collected" : "- not collected"}
            </Text>
            <Text style={styles.rowMeta}>
              {lat.toFixed(5)}, {lon.toFixed(5)}
              {distance != null ? ` - ${Math.round(distance)} m away` : ""}
            </Text>
          </View>
        </TouchableOpacity>
      );
    },
    [position, visitedIds],
  );

  return (
    <SafeAreaView style={styles.safe}>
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
          />
        )}

        {activeTab === "list" && (
          <View style={styles.listWrap}>
            <Text style={styles.listHeader} testID="list-count">
              {loading ? "Loading..." : `${filteredPois.length} places`}
              {error ? ` - ${error}` : ""}
            </Text>
            <FlatList
              data={filteredPois}
              keyExtractor={(item) => String(item.properties.id)}
              renderItem={renderListItem}
              testID="poi-list"
            />
          </View>
        )}

        {activeTab === "profile" && (
          <View style={styles.profileWrap} testID="profile-screen">
            <Text style={styles.profileTitle}>Profile</Text>
            <Text style={styles.profileText}>
              Log in to sync visits across web and mobile. Anonymous browsing stays read-only.
            </Text>
            {statsLoading && !stats ? (
              <View style={styles.statsBox} testID="stats-loading">
                <Text style={styles.statsText}>Loading stats...</Text>
              </View>
            ) : statsUnauthorized ? (
              <View style={styles.statsBox} testID="login-hint">
                <Text style={styles.statsText}>Log in to see your stats and history.</Text>
                <Text style={styles.statsText}>
                  On this map: {filteredPois.length} loaded, {collectedCount} collected.
                </Text>
                <TextInput
                  style={styles.input}
                  testID="login-email"
                  value={email}
                  onChangeText={setEmail}
                  placeholder="Email"
                  autoCapitalize="none"
                  keyboardType="email-address"
                />
                <TextInput
                  style={styles.input}
                  testID="login-password"
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Password"
                  secureTextEntry
                />
                <TouchableOpacity
                  style={styles.loginButton}
                  testID="login-submit"
                  onPress={handleLogin}
                  disabled={loginBusy}
                >
                  <Text style={styles.loginButtonText}>
                    {loginBusy ? "Logging in..." : "Log in"}
                  </Text>
                </TouchableOpacity>
                {loginError ? (
                  <Text style={styles.errorText} testID="login-error">
                    {loginError}
                  </Text>
                ) : null}
              </View>
            ) : statsError && !stats ? (
              <View style={styles.statsBox} testID="stats-error">
                <Text style={styles.statsText}>Failed to load stats: {statsError}</Text>
                <Text style={styles.statsText}>
                  On this map: {filteredPois.length} loaded, {collectedCount} collected.
                </Text>
              </View>
            ) : stats ? (
              <>
                <View style={styles.statsBox} testID="stats-card">
                  <Text style={styles.statsText} testID="stats-total">
                    Collected: {stats.collected} / {stats.total_pois}
                  </Text>
                  <Text style={styles.statsText} testID="stats-completion">
                    Completion: {stats.completion_pct}% complete
                  </Text>
                  {stats.by_category.map((c) => (
                    <Text key={c.slug} style={styles.statsText} testID={`stat-${c.slug}`}>
                      {c.name}: {c.collected} / {c.total} ({c.completion_pct}%)
                    </Text>
                  ))}
                  <Text style={styles.statsText} testID="stats-local">
                    On this map: {filteredPois.length} loaded, {collectedCount} collected.
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.loginButton}
                  testID="logout-button"
                  onPress={handleLogout}
                >
                  <Text style={styles.loginButtonText}>Log out</Text>
                </TouchableOpacity>
              </>
            ) : (
              <View style={styles.statsBox} testID="stats-loading">
                <Text style={styles.statsText}>Loading stats...</Text>
              </View>
            )}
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
          <Text style={[styles.tabText, activeTab === "map" && styles.tabTextActive]}>Map</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, activeTab === "list" && styles.tabActive]}
          onPress={() => setActiveTab("list")}
          accessibilityRole="button"
          testID="tab-list"
        >
          <Text style={[styles.tabText, activeTab === "list" && styles.tabTextActive]}>List</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, activeTab === "profile" && styles.tabActive]}
          onPress={() => setActiveTab("profile")}
          accessibilityRole="button"
          testID="tab-profile"
        >
          <Text style={[styles.tabText, activeTab === "profile" && styles.tabTextActive]}>
            Profile
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#fff" },
  content: { flex: 1 },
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
});
