/**
 * Mobile map per 9.3 + 10 + 13.3 + 13.1 + 9.2 + 11 + 13.2 + 9.5.
 * react-native-maps MapView with clustered markers from visible region bbox.
 * Category filter chips. Collected dimming via visitedIds set.
 * Tap marker shows name, distance, collected state, coords plus Collect.
 * Tap on a cluster zooms in, tap on a POI opens its detail.
 * Collect is offline-safe with an idempotent pending queue - network-level
 * failure enqueues the exact payload and shows Saved offline - will sync.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import MapView, { Circle, Marker, type Region } from "react-native-maps";
import * as Haptics from "expo-haptics";
import { categoryTokens, haversineMeters, t as tr } from "@su-tu/shared";
import type { Locale } from "@su-tu/shared";
import {
  VisitApiError,
  newClientUuid,
  postVisit,
  type Category,
  type PoiFeature,
  type PostVisitInput,
  type VisitSuccess,
} from "../lib/api";
import {
  enqueuePendingVisit,
  loadPendingVisits,
  removePendingVisit,
} from "../lib/pendingVisits";
import {
  clusterPois,
  nextRegionForCluster,
  type ClusterItem,
} from "../lib/clustering";
import type { MobilePosition } from "../hooks/useLocation";

export const CZ_INITIAL_REGION: Region = {
  latitude: 49.8,
  longitude: 15.5,
  latitudeDelta: 3.5,
  longitudeDelta: 6.0,
};

/** Convert visible region to bbox string minLon,minLat,maxLon,maxLat per 13.3. */
export function bboxFromRegion(region: Region): string {
  const minLat = region.latitude - region.latitudeDelta / 2;
  const maxLat = region.latitude + region.latitudeDelta / 2;
  const minLon = region.longitude - region.longitudeDelta / 2;
  const maxLon = region.longitude + region.longitudeDelta / 2;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return [
    clamp(minLon, -180, 180).toFixed(5),
    clamp(minLat, -90, 90).toFixed(5),
    clamp(maxLon, -180, 180).toFixed(5),
    clamp(maxLat, -90, 90).toFixed(5),
  ].join(",");
}

type Translate = (
  key: Parameters<typeof tr>[1],
  params?: Record<string, string | number>,
) => string;

/** Format an ISO cooldown date in the active locale, never as a raw ISO string. */
export function formatCooldownDate(iso: string, locale: Locale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return date.toLocaleString(locale === "cs" ? "cs-CZ" : "en-GB", {
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    // Hermes without full Intl support - keep a readable local date.
    return `${date.getDate()}. ${date.getMonth() + 1}. ${date.getFullYear()}`;
  }
}

/** Localized revisit cooldown message for a 409 REVISIT_COOLDOWN response. */
export function cooldownMessage(
  error: { next_revisit_at?: string | null },
  translate: Translate,
  locale: Locale,
): string {
  const next = error.next_revisit_at;
  if (!next) return translate("detail.revisitCooldownNoDate");
  return translate("detail.revisitCooldown", {
    date: formatCooldownDate(next, locale),
  });
}

export function markerColorFor(categorySlug: string, fallback?: string): string {
  const token = (categoryTokens as Record<string, { color: string }>)[categorySlug];
  if (token?.color) return token.color;
  if (fallback) return fallback;
  return "#1e40af";
}

/**
 * Replay queued offline collects with their original client_uuid.
 * Removes entries on success or on non-retryable 4xx, keeps entries on
 * 429, 5xx or network failure for a later attempt.
 */
export async function flushPendingQueue(): Promise<void> {
  let queued: PostVisitInput[] = [];
  try {
    queued = await loadPendingVisits();
  } catch {
    return;
  }
  for (const item of queued) {
    try {
      await postVisit(item);
      try {
        await removePendingVisit(item.client_uuid);
      } catch {
        // ignore clear failure
      }
    } catch (e) {
      if (e instanceof VisitApiError) {
        if (e.status === 429) {
          continue;
        }
        if (e.status >= 500) {
          continue;
        }
        if (e.status >= 400 && e.status < 500) {
          try {
            await removePendingVisit(item.client_uuid);
          } catch {
            // ignore clear failure
          }
          continue;
        }
        continue;
      }
      // Network-level failure keeps the entry for later.
      continue;
    }
  }
}

export type MapScreenProps = {
  pois: PoiFeature[];
  categories: Category[];
  activeCategory: string | null;
  onCategoryChange: (slug: string | null) => void;
  visitedIds: Set<number>;
  userLocation: MobilePosition | null;
  selected: PoiFeature | null;
  onSelect: (poi: PoiFeature | null) => void;
  onRegionChange: (bbox: string) => void;
  locating: boolean;
  onLocate: () => void;
  locationError: string | null;
  onCollected?: (visit: VisitSuccess) => void;
  locale?: Locale;
};

export default function MapScreen({
  pois,
  categories,
  activeCategory,
  onCategoryChange,
  visitedIds,
  userLocation,
  selected,
  onSelect,
  onRegionChange,
  locating,
  onLocate,
  locationError,
  onCollected,
  locale = "cs",
}: MapScreenProps) {
  const t = (key: Parameters<typeof tr>[1], params?: Record<string, string | number>) =>
    tr(locale, key, params);
  const mapRef = useRef<MapView | null>(null);
  const [collecting, setCollecting] = useState(false);
  const [collectMsg, setCollectMsg] = useState<string | null>(null);
  const [collectOk, setCollectOk] = useState(false);
  const [visitResult, setVisitResult] = useState<VisitSuccess | null>(null);
  const [region, setRegion] = useState<Region>(CZ_INITIAL_REGION);

  const selectedId = selected?.properties.id ?? null;
  useEffect(() => {
    setCollecting(false);
    setCollectMsg(null);
    setCollectOk(false);
    setVisitResult(null);
  }, [selectedId]);

  // Replay the pending offline queue on mount with selected set.
  useEffect(() => {
    if (selectedId == null) return;
    void flushPendingQueue();
  }, [selectedId]);

  const clustered = useMemo(
    () => clusterPois(pois, region, { visitedIds }),
    [pois, region, visitedIds],
  );

  const handleRegionComplete = (next: Region) => {
    setRegion(next);
    onRegionChange(bboxFromRegion(next));
  };

  const handleClusterPress = (cluster: ClusterItem) => {
    const next = nextRegionForCluster(cluster, region);
    setRegion(next);
    onRegionChange(bboxFromRegion(next));
    if (mapRef.current) {
      mapRef.current.animateToRegion(next, 300);
    }
  };

  const handleLocatePress = () => {
    onLocate();
    if (userLocation && mapRef.current) {
      mapRef.current.animateToRegion(
        {
          latitude: userLocation.lat,
          longitude: userLocation.lon,
          latitudeDelta: 0.05,
          longitudeDelta: 0.05,
        },
        500,
      );
    }
  };

  const selectedDistance =
    selected && userLocation
      ? haversineMeters(
          { lat: userLocation.lat, lon: userLocation.lon },
          {
            lat: selected.geometry.coordinates[1],
            lon: selected.geometry.coordinates[0],
          },
        )
      : null;

  const selectedCollected = selected ? visitedIds.has(selected.properties.id) : false;

  const accuracyCircleRadius =
    userLocation != null &&
    typeof userLocation.accuracy === "number" &&
    Number.isFinite(userLocation.accuracy)
      ? userLocation.accuracy
      : null;

  const targetCircleRadius =
    (selected
      ? (categoryTokens as Record<string, { defaultRadiusM?: number }>)[
          selected.properties.category_slug
        ]?.defaultRadiusM
      : undefined) ?? 50;

  const collectDisabled = selectedCollected || collecting || userLocation == null;

  // Discovery note for the last successful collect: first finder, top 10, a
  // paid revisit, or plain base points. The yearly cap wins over all of them.
  const rankNote = visitResult?.revisit_capped
    ? null
    : visitResult && (visitResult.points_breakdown?.revisit_awarded ?? 0) > 0
      ? t("detail.revisitNote")
      : visitResult?.visit_rank === 1
        ? t("detail.firstFinder")
        : visitResult?.visit_rank != null && visitResult.visit_rank <= 10
          ? t("detail.topTen")
          : visitResult
            ? t("detail.regularFinder")
            : null;

  const handleCollect = async () => {
    if (!selected || !userLocation || collecting || selectedCollected) return;
    setCollecting(true);
    setCollectMsg(null);
    setCollectOk(false);
    setVisitResult(null);
    const accuracy = userLocation.accuracy ?? 50;
    let timestamp: string;
    try {
      const d = new Date(userLocation.timestamp);
      timestamp = Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
    } catch {
      timestamp = new Date().toISOString();
    }
    const payload: PostVisitInput = {
      poi_id: selected.properties.id,
      lat: userLocation.lat,
      lon: userLocation.lon,
      accuracy,
      timestamp,
      client_uuid: newClientUuid(),
      is_mock: userLocation.is_mock,
      speed_mps: userLocation.speed_mps,
    };
    try {
      const visit = await postVisit(payload);
      try {
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch {
        // haptics is best-effort on device
      }
      setCollectOk(true);
      setVisitResult(visit);
      setCollectMsg(
        visit.was_already_collected ? t("detail.alreadyCollected") : t("detail.collectedOk"),
      );
      onCollected?.(visit);
      // Replay the queue on next successful collect.
      try {
        await flushPendingQueue();
      } catch {
        // keep success message even if replay fails
      }
    } catch (e) {
      setCollectOk(false);
      if (e instanceof VisitApiError) {
        if (e.status === 401) {
          setCollectMsg(t("detail.loginToCollect"));
        } else if (e.status === 429) {
          setCollectMsg(
            e.retryAfter != null
              ? t("detail.rateLimitedWait", { seconds: e.retryAfter })
              : t("detail.rateLimited"),
          );
        } else if (e.status === 409 || e.code === "REVISIT_COOLDOWN") {
          // Show the formatted cooldown date, never the raw server English.
          setCollectMsg(cooldownMessage(e, t, locale));
        } else if (
          e.status === 400 &&
          (e.code === "TOO_FAR" ||
            e.code === "BAD_ACCURACY" ||
            e.code === "STALE_FIX" ||
            e.code === "MOCK_LOCATION" ||
            e.code === "TOO_FAST")
        ) {
          setCollectMsg(e.detail);
        } else {
          setCollectMsg(e.detail || t("detail.collectFailed"));
        }
      } else {
        // Network-level failure enqueues the exact payload that was attempted.
        try {
          await enqueuePendingVisit(payload);
        } catch {
          // ignore queue persist failure
        }
        setCollectMsg(t("detail.savedOffline"));
      }
    } finally {
      setCollecting(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.chipsRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <TouchableOpacity
            style={[styles.chip, activeCategory === null && styles.chipActive]}
            onPress={() => onCategoryChange(null)}
            accessibilityRole="button"
          >
            <Text style={[styles.chipText, activeCategory === null && styles.chipTextActive]}>
              {t("filter.all")}
            </Text>
          </TouchableOpacity>
          {categories.map((c) => {
            const active = activeCategory === c.slug;
            return (
              <TouchableOpacity
                key={c.slug}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => onCategoryChange(active ? null : c.slug)}
                accessibilityRole="button"
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {locale === "en" && c.name_en ? c.name_en : c.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      <MapView
        ref={mapRef}
        style={styles.map}
        initialRegion={CZ_INITIAL_REGION}
        onRegionChangeComplete={handleRegionComplete}
        showsUserLocation={userLocation !== null}
        testID="map-view"
      >
        {clustered.map((item) => {
          if (item.kind === "cluster") {
            const cluster = item;
            return (
              <Marker
                key={cluster.id}
                coordinate={{ latitude: cluster.latitude, longitude: cluster.longitude }}
                pinColor={cluster.allCollected ? "#15803d" : "#0f172a"}
                opacity={cluster.allCollected ? 0.6 : 1.0}
                title={t("map.places", { count: cluster.count })}
                description={
                  cluster.allCollected ? t("map.allCollectedZoom") : t("map.tapToZoom")
                }
                onPress={() => handleClusterPress(cluster)}
                testID={`cluster-${cluster.id}`}
              />
            );
          }
          const poi = item.poi;
          const [lon, lat] = poi.geometry.coordinates;
          const collected = visitedIds.has(poi.properties.id);
          const color = markerColorFor(poi.properties.category_slug);
          return (
            <Marker
              key={poi.properties.id}
              coordinate={{ latitude: lat, longitude: lon }}
              pinColor={color}
              opacity={collected ? 0.45 : 1.0}
              title={poi.properties.name}
              description={collected ? t("detail.collectedBadge") : t("detail.notCollectedBadge")}
              onPress={() => onSelect(poi)}
              testID={`marker-${poi.properties.id}`}
            />
          );
        })}
        {accuracyCircleRadius != null && userLocation && (
          <Circle
            center={{ latitude: userLocation.lat, longitude: userLocation.lon }}
            radius={accuracyCircleRadius}
            fillColor="rgba(59,130,246,0.15)"
            strokeColor="rgba(59,130,246,0.6)"
            strokeWidth={1}
            testID="accuracy-circle"
          />
        )}
        {selected && (
          <Circle
            center={{
              latitude: selected.geometry.coordinates[1],
              longitude: selected.geometry.coordinates[0],
            }}
            radius={targetCircleRadius}
            fillColor="rgba(245,158,11,0.12)"
            strokeColor="rgba(245,158,11,0.8)"
            strokeWidth={2}
            testID="target-circle"
          />
        )}
      </MapView>

      {userLocation?.accuracy != null && (
        <View style={styles.accuracyBadge} testID="accuracy-badge">
          <Text style={styles.accuracyText}>
            {t("map.gpsAccuracy", { count: Math.round(userLocation.accuracy) })}
          </Text>
        </View>
      )}

      <TouchableOpacity
        style={styles.locateButton}
        onPress={handleLocatePress}
        accessibilityRole="button"
        testID="locate-button"
      >
        <Text style={styles.locateText}>
          {locating ? t("map.locating") : t("map.locateMe")}
        </Text>
      </TouchableOpacity>

      {locationError && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{locationError}</Text>
        </View>
      )}

      {selected && (
        <View style={styles.detailCard} testID="poi-detail">
          <Text style={styles.detailName}>{selected.properties.name}</Text>
          <Text style={styles.detailMeta}>
            {selected.properties.category_slug === "soutok"
              ? t("filter.soutok")
              : selected.properties.category_slug === "pramen"
                ? t("filter.pramen")
                : selected.properties.category_slug}{" "}
            {selectedCollected
              ? `- ${t("detail.collectedBadge").toLowerCase()}`
              : `- ${t("detail.notCollectedBadge").toLowerCase()}`}
          </Text>
          <Text style={styles.detailMeta} testID="poi-coords">
            {selected.geometry.coordinates[1].toFixed(5)}, {selected.geometry.coordinates[0].toFixed(5)}
          </Text>
          {selectedDistance != null && (
            <Text style={styles.detailMeta} testID="poi-distance">
              {t("map.mAway", { count: Math.round(selectedDistance) })}
              {userLocation?.accuracy != null
                ? ` (${t("map.gpsAccuracy", { count: Math.round(userLocation.accuracy) })})`
                : ""}
            </Text>
          )}
          {selected.properties.points_value != null && (
            <Text style={styles.detailPoints} testID="points-value">
              {t("detail.pointsValue")}: {selected.properties.points_value}
            </Text>
          )}
          <TouchableOpacity
            style={[styles.collectButton, collectDisabled && styles.collectButtonDisabled]}
            onPress={handleCollect}
            disabled={collectDisabled}
            accessibilityRole="button"
            accessibilityState={{ disabled: collectDisabled }}
            testID="collect-button"
          >
            <Text
              style={[styles.collectText, collectDisabled && styles.collectTextDisabled]}
            >
              {selectedCollected
                ? t("detail.collectedBtn")
                : collecting
                  ? t("detail.collecting")
                  : t("detail.collect")}
            </Text>
          </TouchableOpacity>
          {collectMsg && (
            <Text
              style={[styles.collectStatus, collectOk ? styles.collectOk : styles.collectError]}
              testID="collect-status"
            >
              {collectMsg}
            </Text>
          )}
          {visitResult && (
            <View style={styles.visitPoints} testID="visit-points">
              {visitResult.points_awarded != null && (
                <Text style={styles.collectOk}>
                  {t("detail.visitPoints", { points: visitResult.points_awarded })}
                </Text>
              )}
              {visitResult.visit_rank != null && (
                <Text style={styles.detailMeta} testID="visit-rank">
                  {t("detail.visitRank", { rank: visitResult.visit_rank })}
                </Text>
              )}
              {rankNote && <Text style={styles.detailMeta}>{rankNote}</Text>}
              {visitResult.revisit_capped && (
                <Text style={styles.collectError} testID="revisit-capped">
                  {t("detail.revisitCapped")}
                </Text>
              )}
              {visitResult.next_revisit_at && (
                <Text style={styles.detailMeta} testID="next-revisit">
                  {t("detail.nextRevisit", {
                    date: formatCooldownDate(visitResult.next_revisit_at, locale),
                  })}
                </Text>
              )}
            </View>
          )}
          {!userLocation && !selectedCollected && (
            <Text style={styles.collectHint} testID="collect-hint">
              {t("detail.locateToEnable")}
            </Text>
          )}
          <TouchableOpacity onPress={() => onSelect(null)} accessibilityRole="button">
            <Text style={styles.detailClose}>{t("map.close")}</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  chipsRow: { paddingVertical: 8, paddingHorizontal: 8, backgroundColor: "#fff" },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: "#f1f5f9",
    marginRight: 8,
  },
  chipActive: { backgroundColor: "#1e40af" },
  chipText: { color: "#334155", fontSize: 13 },
  chipTextActive: { color: "#fff", fontWeight: "600" },
  map: { flex: 1 },
  accuracyBadge: {
    position: "absolute",
    top: 56,
    left: 12,
    backgroundColor: "rgba(255,255,255,0.95)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  accuracyText: { fontSize: 12, color: "#334155" },
  locateButton: {
    position: "absolute",
    right: 12,
    bottom: 140,
    backgroundColor: "#fff",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    elevation: 2,
  },
  locateText: { color: "#1e40af", fontWeight: "600" },
  errorBox: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 110,
    backgroundColor: "#fef2f2",
    padding: 8,
    borderRadius: 8,
  },
  errorText: { color: "#b91c1c", fontSize: 12 },
  detailCard: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 12,
    backgroundColor: "#fff",
    padding: 12,
    borderRadius: 12,
    elevation: 3,
  },
  detailName: { fontSize: 16, fontWeight: "600" },
  detailMeta: { fontSize: 13, color: "#475569", marginTop: 2 },
  detailPoints: { fontSize: 13, color: "#1e40af", marginTop: 2, fontWeight: "600" },
  detailClose: { color: "#1e40af", marginTop: 8, fontWeight: "600" },
  collectButton: {
    marginTop: 10,
    backgroundColor: "#1e40af",
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  collectButtonDisabled: { backgroundColor: "#cbd5e1" },
  collectText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  collectTextDisabled: { color: "#475569" },
  collectStatus: { fontSize: 13, marginTop: 8 },
  visitPoints: { marginTop: 8 },
  collectOk: { color: "#15803d" },
  collectError: { color: "#b91c1c" },
  collectHint: { fontSize: 12, color: "#64748b", marginTop: 6 },
});
