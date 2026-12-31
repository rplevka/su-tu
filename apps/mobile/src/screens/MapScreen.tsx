/**
 * Mobile map per 9.3 + 10 + 13.3 + 13.1 + 9.2 + 11 + 13.2 + 9.5.
 * Leaflet + OpenStreetMap inside a WebView with clustered markers from
 * the visible region bbox. No Google Maps key required.
 * Category filter chips. Collected dimming via visitedIds set.
 * Tap marker shows name, distance, collected state, coords plus Collect.
 * Tap on a cluster zooms in, tap on a POI opens its detail.
 * Collect is offline-safe with an idempotent pending queue - network-level
 * failure enqueues the exact payload and shows Saved offline - will sync.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Image,
  Linking,
  Modal,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import * as Haptics from "expo-haptics";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";
import {
  INITIAL_ROTATION_STATE,
  TRANSPORT_MODES,
  categoryTokens,
  haversineMeters,
  t as tr,
  toggleHeadingUp,
  toggleRotationLock,
  type Locale,
  type RotationLockState,
  type TransportMode,
} from "@su-tu/shared";
import {
  VisitApiError,
  fetchPoiVisitBook,
  fetchRiverSprings,
  getApiBase,
  newClientUuid,
  postVisit,
  saveVisitReview,
  uploadVisitPhoto,
  visitPhotoUrl,
  type PoiFeature,
  type PoiVisitBook,
  type PostVisitInput,
  type RiverSpring,
  type VisitSuccess,
} from "../lib/api";
import { enqueuePendingVisit, syncPendingVisits } from "../lib/pendingVisits";
import {
  inAppNavigationPermissionAction,
  type PermissionId,
  type PermissionStatuses,
} from "../lib/permissions";

export { loadPendingVisits, removePendingVisit } from "../lib/pendingVisits";
import {
  clusterPois,
  nextRegionForCluster,
  type ClusterItem,
  type ClusterRegion,
} from "../lib/clustering";
import {
  leafletCompassHeadingScript,
  leafletCompassModeScript,
  leafletFlyToScript,
  leafletFollowScript,
  leafletHtml,
  leafletNavigationScript,
  leafletRotationLockScript,
  leafletUnitsScript,
  leafletUpdateScript,
  leafletUserScript,
  parseLeafletMessage,
} from "../lib/leafletMap";
import { ChevronRightIcon, DropletIcon, ShareIcon } from "../components/MapIcons";
import type { MobilePosition } from "../hooks/useLocation";
import { useInAppNavigation } from "../hooks/useInAppNavigation";
import { createHeadingSmoother } from "../lib/heading";
import {
  buildAppleMapsNavigationUrl,
  buildGeoNavigationUrl,
  buildMapyNavigationUrl,
  navigationStatus,
  type NavigationTarget,
} from "../lib/navigation";
import { buildPoiShareUrl } from "../lib/share";
import { getWebBase } from "../lib/apiBase";
import { formatDistance, type Units } from "../lib/units";

export type Region = ClusterRegion;

export const MAX_VISIT_PHOTOS = 5;
export const FOLLOW_REGION_THROTTLE_MS = 2000;
export const HEADING_UI_INTERVAL_MS = 250;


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

export type VisitPhotoDraft = {
  image_base64: string;
  preview_uri: string;
};

export async function prepareVisitPhotoDraft(
  asset: ImagePicker.ImagePickerAsset,
): Promise<VisitPhotoDraft | null> {
  if (!asset.uri) return null;
  const width = asset.width ?? 0;
  const height = asset.height ?? 0;
  const longest = Math.max(width, height);
  const resized = await ImageManipulator.manipulateAsync(
    asset.uri,
    longest > 1024
      ? [
          width >= height
            ? { resize: { width: 1024 } }
            : { resize: { height: 1024 } },
        ]
      : [],
    {
      compress: 0.82,
      format: ImageManipulator.SaveFormat.JPEG,
      base64: true,
    },
  );
  if (!resized.base64) return null;
  return {
    image_base64: resized.base64,
    preview_uri: resized.uri ?? asset.uri,
  };
}

/**
 * Replay queued offline collects with their original client_uuid.
 * Removes entries on success or on non-retryable 4xx, keeps entries on
 * 429, 5xx or network failure for a later attempt.
 */
export async function flushPendingQueue(): Promise<VisitSuccess[]> {
  const result = await syncPendingVisits();
  return result.synced;
}

export type MapScreenProps = {
  pois: PoiFeature[];
  visitedIds: Set<number>;
  userLocation: MobilePosition | null;
  selected: PoiFeature | null;
  onSelect: (poi: PoiFeature | null) => void;
  onRegionChange: (bbox: string) => void;
  locating: boolean;
  onLocate: () => void;
  locationError: string | null;
  onCollected?: (visit: VisitSuccess) => void;
  permissionsStatuses?: PermissionStatuses;
  onPermissionMissing?: (id: PermissionId) => void;
  locale?: Locale;
  units: Units;
};

export default function MapScreen({
  pois,
  visitedIds,
  userLocation,
  selected,
  onSelect,
  onRegionChange,
  locating,
  onLocate,
  locationError,
  onCollected,
  permissionsStatuses,
  onPermissionMissing,
  locale = "cs",
  units,
}: MapScreenProps) {
  const t = (key: Parameters<typeof tr>[1], params?: Record<string, string | number>) =>
    tr(locale, key, params);
  const webRef = useRef<WebView | null>(null);
  const centerOnFix = useRef(false);
  const autoCenteredRef = useRef(false);
  const mapTouchedRef = useRef(false);
  const lastFollowed = useRef<{ lat: number; lon: number } | null>(null);
  const lastFollowRegionAt = useRef(0);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [heading, setHeading] = useState<number | null>(null);
  const [following, setFollowing] = useState(false);
  const [rotation, setRotation] = useState<RotationLockState>(INITIAL_ROTATION_STATE);
  const { rotationLocked, rotateMap } = rotation;
  const rotationLockLabel = t(rotationLocked ? "map.unlockRotation" : "map.lockRotation");
  const [navigationTarget, setNavigationTarget] = useState<NavigationTarget | null>(null);
  const [externalNavError, setExternalNavError] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const navFitPending = useRef(false);
  const [collecting, setCollecting] = useState(false);
  const [collectMsg, setCollectMsg] = useState<string | null>(null);
  const [collectOk, setCollectOk] = useState(false);
  const [visitResult, setVisitResult] = useState<VisitSuccess | null>(null);
  const [book, setBook] = useState<PoiVisitBook | null>(null);
  const [bookLoading, setBookLoading] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewSaving, setReviewSaving] = useState(false);
  const [reviewMsg, setReviewMsg] = useState<string | null>(null);
  const [reviewTransport, setReviewTransport] = useState<TransportMode | null>(null);
  const [reviewPhotos, setReviewPhotos] = useState<
    { image_base64: string; preview_uri: string }[]
  >([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [visitLogOpen, setVisitLogOpen] = useState(false);
  const [riverSprings, setRiverSprings] = useState<RiverSpring[]>([]);
  const [region, setRegion] = useState<Region>(CZ_INITIAL_REGION);
  const sheetAnim = useRef(new Animated.Value(400)).current;
  const mapSource = useMemo(
    () => ({
      html: leafletHtml(CZ_INITIAL_REGION),
      baseUrl: `${getWebBase()}/`,
    }),
    [],
  );
  const navigation = useInAppNavigation({
    target: navigationTarget,
    initialPosition: userLocation
      ? {
          lat: userLocation.lat,
          lon: userLocation.lon,
          accuracy: userLocation.accuracy,
        }
      : null,
    locale,
    units,
    skipNotificationPermissionRequest: permissionsStatuses
      ? !permissionsStatuses.notifications.granted
      : false,
  });
  const navigationOrigin =
    navigation.position ??
    (userLocation ? { lat: userLocation.lat, lon: userLocation.lon } : null);
  const navigationOriginLat = navigationOrigin?.lat ?? null;
  const navigationOriginLon = navigationOrigin?.lon ?? null;
  const navStatus =
    navigationTarget && navigationOrigin
      ? navigationStatus(navigationOrigin, navigationTarget, heading ?? 0)
      : null;
  const displayedUser = userLocation
    ? {
        lat: userLocation.lat,
        lon: userLocation.lon,
        accuracy: userLocation.accuracy,
      }
    : navigation.position
      ? {
          lat: navigation.position.lat,
          lon: navigation.position.lon,
          accuracy: navigation.position.accuracy ?? null,
        }
      : null;
  const displayedUserLat = displayedUser?.lat ?? null;
  const displayedUserLon = displayedUser?.lon ?? null;
  const displayedUserAccuracy = displayedUser?.accuracy ?? null;

  const sendMap = (script: string) => {
    webRef.current?.injectJavaScript(script);
  };

  const animateToRegion = (next: Region, duration = 300) => {
    sendMap(leafletFlyToScript(next, duration));
  };

  // Startup auto-locate centers once on the first fix without entering follow mode.
  useEffect(() => {
    if (!mapReady || !userLocation) return;
    if (autoCenteredRef.current) return;
    autoCenteredRef.current = true;
    if (following || mapTouchedRef.current) return;
    animateToRegion(
      {
        latitude: userLocation.lat,
        longitude: userLocation.lon,
        latitudeDelta: 0.02,
        longitudeDelta: 0.02,
      },
      400,
    );
  }, [mapReady, userLocation, following]);

  useEffect(() => {
    let disposed = false;
    let subscription: Location.LocationSubscription | null = null;
    let lastUpdate = 0;
    const smoother = createHeadingSmoother();
    Location.watchHeadingAsync((value) => {
      const now = Date.now();
      if (now - lastUpdate < HEADING_UI_INTERVAL_MS) return;
      lastUpdate = now;
      const raw = value.trueHeading >= 0 ? value.trueHeading : value.magHeading;
      if (!Number.isFinite(raw) || raw < 0) return;
      setHeading(smoother.push(raw, now));
    })
      .then((sub) => {
        if (disposed) sub.remove();
        else subscription = sub;
      })
      .catch(() => {
        // Compass is optional; the blue dot still works without it.
      });
    return () => {
      disposed = true;
      subscription?.remove();
    };
  }, []);

  useEffect(() => {
    if (!mapReady) return;
    sendMap(leafletUnitsScript(units));
  }, [mapReady, units]);

  useEffect(() => {
    if (!mapReady) return;
    sendMap(leafletRotationLockScript(rotationLocked, rotationLockLabel));
  }, [mapReady, rotationLocked, rotationLockLabel]);

  useEffect(() => {
    if (!mapReady) return;
    sendMap(leafletCompassModeScript(rotateMap));
  }, [mapReady, rotateMap]);

  useEffect(() => {
    if (!mapReady) return;
    sendMap(leafletCompassHeadingScript(heading));
  }, [mapReady, heading]);

  useEffect(() => {
    if (!mapReady) return;
    if (
      !navigationTarget ||
      navigationOriginLat == null ||
      navigationOriginLon == null
    ) {
      sendMap(leafletNavigationScript(null));
      return;
    }
    sendMap(
      leafletNavigationScript({
        from: { lat: navigationOriginLat, lon: navigationOriginLon },
        to: { lat: navigationTarget.lat, lon: navigationTarget.lon },
        fit: navFitPending.current,
      }),
    );
    navFitPending.current = false;
  }, [mapReady, navigationTarget, navigationOriginLat, navigationOriginLon]);

  useEffect(() => {
    if (!mapReady || !following || !userLocation) return;
    if (centerOnFix.current) {
      centerOnFix.current = false;
      lastFollowed.current = { lat: userLocation.lat, lon: userLocation.lon };
      animateToRegion(
        {
          latitude: userLocation.lat,
          longitude: userLocation.lon,
          latitudeDelta: 0.02,
          longitudeDelta: 0.02,
        },
        500,
      );
      return;
    }
    const previous = lastFollowed.current;
    if (
      previous &&
      Math.abs(previous.lat - userLocation.lat) < 1e-7 &&
      Math.abs(previous.lon - userLocation.lon) < 1e-7
    ) {
      return;
    }
    lastFollowed.current = { lat: userLocation.lat, lon: userLocation.lon };
    sendMap(leafletFollowScript(userLocation.lat, userLocation.lon));
  }, [mapReady, following, userLocation]);

  useEffect(() => {
    if (!locationError) return;
    setFollowing(false);
    centerOnFix.current = false;
  }, [locationError]);

  const selectedId = selected?.properties.id ?? null;
  useEffect(() => {
    if (selectedId == null) return;
    setFollowing(false);
    mapTouchedRef.current = true;
    centerOnFix.current = false;
    sheetAnim.setValue(380);
    Animated.timing(sheetAnim, {
      toValue: 0,
      duration: 220,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [selectedId, sheetAnim]);

  const closeDetail = () => {
    Animated.timing(sheetAnim, {
      toValue: 420,
      duration: 180,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) onSelect(null);
    });
  };
  useEffect(() => {
    setCollecting(false);
    setCollectMsg(null);
    setCollectOk(false);
    setVisitResult(null);
    setBook(null);
    setReviewOpen(false);
    setReviewRating(0);
    setReviewComment("");
    setReviewTransport(null);
    setReviewPhotos([]);
    setPhotoError(null);
    setReviewMsg(null);
    setVisitLogOpen(false);
    setExternalNavError(null);
    setShareError(null);
  }, [selectedId]);

  useEffect(() => {
    if (selectedId == null) return;
    let cancelled = false;
    setBookLoading(true);
    fetchPoiVisitBook(selectedId)
      .then((data) => {
        if (!cancelled) setBook(data);
      })
      .catch(() => {
        if (!cancelled) setBook(null);
      })
      .finally(() => {
        if (!cancelled) setBookLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const selectedCategorySlug = selected?.properties.category_slug;
  useEffect(() => {
    setRiverSprings([]);
    if (selectedId == null || selectedCategorySlug !== "soutok") return;
    let cancelled = false;
    fetchRiverSprings(selectedId)
      .then((items) => {
        if (!cancelled) setRiverSprings(items);
      })
      .catch(() => {
        if (!cancelled) setRiverSprings([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, selectedCategorySlug]);

  const mapPois = useMemo(() => {
    if (!selected) return pois;
    if (pois.some((poi) => poi.properties.id === selected.properties.id)) return pois;
    return [...pois, selected];
  }, [pois, selected]);

  // Replay the pending offline queue on mount with selected set.
  useEffect(() => {
    if (selectedId == null) return;
    void flushPendingQueue();
  }, [selectedId]);

  const clustered = useMemo(
    () => clusterPois(mapPois, region, { visitedIds }),
    [mapPois, region, visitedIds],
  );

  const handleOpenSpring = (spring: PoiFeature) => {
    mapTouchedRef.current = true;
    setFollowing(false);
    centerOnFix.current = false;
    const [lon, lat] = spring.geometry.coordinates;
    onSelect(spring);
    const next = {
      latitude: lat,
      longitude: lon,
      latitudeDelta: 0.02,
      longitudeDelta: 0.02,
    };
    setRegion(next);
    onRegionChange(bboxFromRegion(next));
    animateToRegion(next, 500);
  };

  const handleClusterPress = (cluster: ClusterItem) => {
    mapTouchedRef.current = true;
    setFollowing(false);
    centerOnFix.current = false;
    const next = nextRegionForCluster(cluster, region);
    setRegion(next);
    onRegionChange(bboxFromRegion(next));
    animateToRegion(next, 300);
  };

  const handleLocatePress = () => {
    if (following) {
      setFollowing(false);
      centerOnFix.current = false;
      return;
    }
    setFollowing(true);
    lastFollowed.current = null;
    lastFollowRegionAt.current = 0;
    if (userLocation && mapReady) {
      centerOnFix.current = false;
      lastFollowed.current = { lat: userLocation.lat, lon: userLocation.lon };
      animateToRegion(
        {
          latitude: userLocation.lat,
          longitude: userLocation.lon,
          latitudeDelta: 0.02,
          longitudeDelta: 0.02,
        },
        400,
      );
    } else {
      centerOnFix.current = true;
    }
    onLocate();
  };

  const handleRotatePress = () => {
    const next = toggleHeadingUp(rotation);
    setRotation(next);
  };

  const handleRotationLockPress = () => {
    const next = toggleRotationLock(rotation);
    setRotation(next);
  };

  const handleNavigateInApp = (poi: PoiFeature) => {
    const missingPermission = permissionsStatuses
      ? inAppNavigationPermissionAction(permissionsStatuses)
      : null;
    if (missingPermission) {
      onPermissionMissing?.(missingPermission);
      if (missingPermission === "location") return;
    }
    const [lon, lat] = poi.geometry.coordinates;
    setExternalNavError(null);
    navFitPending.current = true;
    setNavigationTarget({
      id: poi.properties.id,
      name: poi.properties.name,
      lat,
      lon,
    });
    closeDetail();
  };

  const handleStopNavigation = () => {
    navFitPending.current = false;
    setNavigationTarget(null);
  };

  const handleExternalNavigation = async (poi: PoiFeature) => {
    setExternalNavError(null);
    const [lon, lat] = poi.geometry.coordinates;
    const name = poi.properties.name;
    try {
      if (Platform.OS === "ios") {
        await Linking.openURL(buildAppleMapsNavigationUrl(lat, lon, name));
      } else {
        await Linking.openURL(buildGeoNavigationUrl(lat, lon, name));
      }
    } catch {
      try {
        await Linking.openURL(buildMapyNavigationUrl(lat, lon, name));
      } catch {
        setExternalNavError(t("nav.externalFailed"));
      }
    }
  };

  const handleSharePoi = async (poi: PoiFeature) => {
    setShareError(null);
    const url = buildPoiShareUrl(poi.properties.id, getApiBase());
    try {
      await Share.share(
        { title: poi.properties.name, message: url, url },
        { dialogTitle: t("detail.share") },
      );
    } catch {
      setShareError(t("detail.shareFailed"));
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

  const targetCircleRadius =
    (selected
      ? (categoryTokens as Record<string, { defaultRadiusM?: number }>)[
          selected.properties.category_slug
        ]?.defaultRadiusM
      : undefined) ?? 50;

  useEffect(() => {
    if (!mapReady) return;
    const markers = clustered.map((item) => {
      if (item.kind === "cluster") {
        return {
          id: item.id,
          kind: "cluster" as const,
          latitude: item.latitude,
          longitude: item.longitude,
          color: item.allCollected ? "#15803d" : "#0f172a",
          count: item.count,
          opacity: item.allCollected ? 0.6 : 1,
        };
      }
      const poi = item.poi;
      const [lon, lat] = poi.geometry.coordinates;
      return {
        id: poi.properties.id,
        kind: "poi" as const,
        latitude: lat,
        longitude: lon,
        color: markerColorFor(poi.properties.category_slug),
        title: poi.properties.name,
        categorySlug: poi.properties.category_slug,
        opacity: visitedIds.has(poi.properties.id) ? 0.45 : 1,
      };
    });
    sendMap(
      leafletUpdateScript({
        markers,
        target: selected
          ? {
              lat: selected.geometry.coordinates[1],
              lon: selected.geometry.coordinates[0],
              radius: targetCircleRadius,
            }
          : null,
        selectedId: selected?.properties.id ?? null,
      }),
    );
  }, [mapReady, clustered, selected, visitedIds, targetCircleRadius]);

  useEffect(() => {
    if (!mapReady) return;
    sendMap(
      leafletUserScript(
        displayedUserLat != null && displayedUserLon != null
          ? {
              lat: displayedUserLat,
              lon: displayedUserLon,
              accuracy: displayedUserAccuracy,
              heading,
            }
          : null,
      ),
    );
  }, [
    mapReady,
    displayedUserLat,
    displayedUserLon,
    displayedUserAccuracy,
    heading,
  ]);

  const handleMapMessage = (event: WebViewMessageEvent) => {
    const message = parseLeafletMessage(event.nativeEvent.data);
    if (!message) return;
    if (message.type === "ready") {
      setMapReady(true);
      setMapError(null);
      return;
    }
    if (message.type === "error") {
      setMapError(message.message);
      return;
    }
    if (message.type === "dismiss") {
      closeDetail();
      return;
    }
    if (message.type === "rotationlock") {
      handleRotationLockPress();
      return;
    }
    if (message.type === "usermove") {
      mapTouchedRef.current = true;
      setFollowing(false);
      centerOnFix.current = false;
      return;
    }
    if (message.type === "region") {
      if (following) {
        const now = Date.now();
        if (now - lastFollowRegionAt.current < FOLLOW_REGION_THROTTLE_MS) return;
        lastFollowRegionAt.current = now;
      }
      setRegion(message.region);
      onRegionChange(bboxFromRegion(message.region));
      return;
    }
    if (message.type === "select") {
      setFollowing(false);
      centerOnFix.current = false;
      const poi = pois.find((item) => item.properties.id === message.id);
      if (poi) onSelect(poi);
      return;
    }
    if (message.type === "cluster") {
      const cluster = clustered.find(
        (item): item is ClusterItem =>
          item.kind === "cluster" && item.id === message.id,
      );
      if (cluster) handleClusterPress(cluster);
    }
  };

  const collectDisabled = selectedCollected || collecting || userLocation == null;
  const azimuth =
    heading == null ? null : ((Math.round(heading) % 360) + 360) % 360;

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

  const refreshBook = async (poiId: number) => {
    try {
      setBook(await fetchPoiVisitBook(poiId));
    } catch {
      // keep the existing book when refresh fails
    }
  };

  const handlePickVisitPhotos = async () => {
    if (reviewSaving) return;
    const remaining = MAX_VISIT_PHOTOS - reviewPhotos.length;
    if (remaining <= 0) {
      setPhotoError(t("detail.photoLimit"));
      return;
    }
    setPhotoError(null);
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsMultipleSelection: true,
        selectionLimit: remaining,
      });
      const assets = picked.canceled ? [] : picked.assets ?? [];
      if (assets.length === 0) return;
      if (assets.length > remaining) setPhotoError(t("detail.photoLimit"));
      const drafts: VisitPhotoDraft[] = [];
      for (const asset of assets.slice(0, remaining)) {
        const draft = await prepareVisitPhotoDraft(asset);
        if (draft) drafts.push(draft);
      }
      setReviewPhotos((current) => [...current, ...drafts].slice(0, MAX_VISIT_PHOTOS));
    } catch {
      setPhotoError(t("detail.photoInvalid"));
    }
  };

  const handleTakeVisitPhoto = async () => {
    if (reviewSaving) return;
    const remaining = MAX_VISIT_PHOTOS - reviewPhotos.length;
    if (remaining <= 0) {
      setPhotoError(t("detail.photoLimit"));
      return;
    }
    setPhotoError(null);
    try {
      const permission = await ImagePicker.getCameraPermissionsAsync();
      if (!permission.granted) {
        onPermissionMissing?.("camera");
        return;
      }
      const picked = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        quality: 0.9,
      });
      const asset = picked.canceled ? null : picked.assets?.[0];
      if (!asset) return;
      const draft = await prepareVisitPhotoDraft(asset);
      if (!draft) return;
      setReviewPhotos((current) => [...current, draft].slice(0, MAX_VISIT_PHOTOS));
    } catch {
      setPhotoError(t("detail.photoInvalid"));
    }
  };

  const handleSaveReview = async () => {
    if (!visitResult || reviewRating < 1 || reviewSaving) return;
    setReviewSaving(true);
    setReviewMsg(null);
    try {
      await saveVisitReview(visitResult.id, {
        rating: reviewRating,
        comment: reviewComment,
        transport: reviewTransport,
      });
    } catch {
      setReviewMsg(t("detail.reviewFailed"));
      setReviewSaving(false);
      return;
    }
    let uploaded = 0;
    try {
      for (const photo of reviewPhotos) {
        await uploadVisitPhoto(visitResult.id, photo.image_base64);
        uploaded += 1;
      }
      setReviewMsg(t("detail.reviewSaved"));
      setReviewOpen(false);
      setReviewTransport(null);
      setReviewPhotos([]);
      setPhotoError(null);
      if (selectedId != null) void refreshBook(selectedId);
    } catch {
      setReviewPhotos((current) => current.slice(uploaded));
      setReviewMsg(t("detail.photoUploadFailed"));
      if (selectedId != null) void refreshBook(selectedId);
    } finally {
      setReviewSaving(false);
    }
  };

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
      setReviewRating(0);
      setReviewComment("");
      setReviewTransport(null);
      setReviewPhotos([]);
      setPhotoError(null);
      setReviewMsg(null);
      setReviewOpen(!visit.was_already_collected);
      setCollectMsg(
        visit.was_already_collected ? t("detail.alreadyCollected") : t("detail.collectedOk"),
      );
      onCollected?.(visit);
      void refreshBook(selected.properties.id);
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
          const keyByCode: Record<string, Parameters<typeof t>[0]> = {
            TOO_FAR: "detail.errorTooFar",
            BAD_ACCURACY: "detail.errorBadAccuracy",
            STALE_FIX: "detail.errorStaleFix",
            MOCK_LOCATION: "detail.errorMockLocation",
            TOO_FAST: "detail.errorTooFast",
          };
          setCollectMsg(t(keyByCode[e.code]) || e.detail);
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
      <View style={styles.map}>
        <WebView
          ref={webRef}
          style={styles.webview}
          originWhitelist={["*"]}
          source={mapSource}
          onMessage={handleMapMessage}
          onLoadEnd={() => setMapReady(true)}
          javaScriptEnabled
          domStorageEnabled
          setSupportMultipleWindows={false}
          mixedContentMode="never"
          applicationNameForUserAgent="su-tu-dev"
          testID="map-view"
        />
      </View>
      {mapError && (
        <View style={styles.mapErrorBox}>
          <Text style={styles.errorText}>{mapError}</Text>
        </View>
      )}

      <View style={styles.mapStatusBadges} pointerEvents="none">
        {userLocation?.accuracy != null && (
          <View style={styles.accuracyBadge} testID="accuracy-badge">
            <Text style={styles.accuracyText}>
              {t("map.gpsAccuracy", { count: Math.round(userLocation.accuracy) })}
            </Text>
          </View>
        )}
        {!rotateMap && (
          <View style={styles.azimuthBadge} testID="azimuth-badge">
            <Text style={styles.azimuthText}>
              {t("map.azimuth", { deg: azimuth == null ? "--" : azimuth })}
            </Text>
          </View>
        )}
      </View>

      {navigationTarget && (
        <View style={styles.navHud} testID="navigation-hud">
          <View style={styles.navHudArrowWrap}>
            <Text
              style={[
                styles.navHudArrow,
                {
                  transform: [{ rotate: `${navStatus?.relativeDeg ?? 0}deg` }],
                },
              ]}
            >
              ↑
            </Text>
          </View>
          <View style={styles.navHudText}>
            <Text style={styles.navHudName} numberOfLines={1}>
              {navigationTarget.name}
            </Text>
            <Text style={styles.navHudDistance} testID="navigation-distance">
              {navStatus
                ? `${formatDistance(navStatus.distanceM, units)} · ${Math.round(navStatus.relativeDeg)}°`
                : t("map.locating")}
            </Text>
            {navigation.error && (
              <Text
                style={styles.navHudError}
                numberOfLines={2}
                testID="navigation-error"
              >
                {navigation.error}
              </Text>
            )}
          </View>
          <TouchableOpacity
            style={styles.navHudStop}
            onPress={handleStopNavigation}
            accessibilityRole="button"
            accessibilityLabel={t("nav.stop")}
            testID="navigation-stop-button"
          >
            <Text style={styles.navHudStopText}>{t("nav.stopShort")}</Text>
          </TouchableOpacity>
        </View>
      )}

      <TouchableOpacity
        style={[
          styles.locateButton,
          selected && styles.locateButtonRaised,
          following && styles.locateButtonActive,
        ]}
        onPress={handleLocatePress}
        accessibilityRole="button"
        accessibilityLabel={t("map.locateMe")}
        accessibilityState={{ busy: locating, selected: following }}
        testID="locate-button"
      >
        <View style={[styles.locateGlyph, locating && styles.locateGlyphBusy]}>
          <View style={[styles.locateRing, following && styles.locateRingActive]} />
          <View style={[styles.locateDot, following && styles.locateDotActive]} />
          <View
            style={[
              styles.locateTick,
              styles.locateTickTop,
              following && styles.locateTickActive,
            ]}
          />
          <View
            style={[
              styles.locateTick,
              styles.locateTickBottom,
              following && styles.locateTickActive,
            ]}
          />
          <View
            style={[
              styles.locateTick,
              styles.locateTickLeft,
              following && styles.locateTickActive,
            ]}
          />
          <View
            style={[
              styles.locateTick,
              styles.locateTickRight,
              following && styles.locateTickActive,
            ]}
          />
        </View>
      </TouchableOpacity>

      <TouchableOpacity
        style={[
          styles.rotateMapButton,
          selected && styles.locateButtonRaised,
          rotateMap && styles.rotateMapButtonActive,
        ]}
        onPress={handleRotatePress}
        accessibilityRole="button"
        accessibilityLabel={t("map.rotateMap")}
        accessibilityState={{ selected: rotateMap }}
        testID="rotate-map-button"
      >
        <View
          style={[
            styles.rotateGlyph,
            azimuth != null
              ? { transform: [{ rotate: `${azimuth}deg` }] }
              : null,
          ]}
        >
          <View
            style={[
              styles.compassArrowUp,
              rotateMap && styles.compassArrowUpActive,
            ]}
          />
          <View
            style={[
              styles.compassArrowDown,
              rotateMap && styles.compassArrowDownActive,
            ]}
          />
        </View>
      </TouchableOpacity>

      {locationError && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{locationError}</Text>
        </View>
      )}

      {selected && (
        <>
        <Animated.View
          style={[
            styles.detailCard,
            { transform: [{ translateY: sheetAnim }] },
          ]}
          testID="poi-detail"
        >
          <ScrollView style={styles.detailScroll} keyboardShouldPersistTaps="handled">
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
              {t("map.away", { distance: formatDistance(selectedDistance, units) })}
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
          {riverSprings.length > 0 && (
            <View style={styles.riverSprings} testID="river-spring-links">
              <Text style={styles.riverSpringsLabel}>{t("detail.riverSprings")}</Text>
              {riverSprings.map(({ spring }) => (
                <TouchableOpacity
                  key={spring.properties.id}
                  style={styles.riverSpringLink}
                  accessibilityRole="button"
                  accessibilityLabel={t("detail.openRiverSpring", {
                    name: spring.properties.name,
                  })}
                  testID={`river-spring-${spring.properties.id}`}
                  onPress={() => handleOpenSpring(spring)}
                >
                  <DropletIcon color="#1e40af" size={16} />
                  <Text style={styles.riverSpringLinkText}>{spring.properties.name}</Text>
                  <ChevronRightIcon color="#1e40af" size={16} />
                </TouchableOpacity>
              ))}
            </View>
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
          <View style={styles.navActions}>
            <TouchableOpacity
              style={styles.navActionButton}
              onPress={() => handleNavigateInApp(selected)}
              accessibilityRole="button"
              accessibilityLabel={t("nav.inApp")}
              testID="navigate-in-app-button"
            >
              <Text style={styles.navActionText}>{t("nav.inApp")}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.navActionButton}
              onPress={() => void handleExternalNavigation(selected)}
              accessibilityRole="button"
              accessibilityLabel={t("nav.external")}
              testID="navigate-external-button"
            >
              <Text style={styles.navActionText}>{t("nav.external")}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.shareIconButton}
              onPress={() => void handleSharePoi(selected)}
              accessibilityRole="button"
              accessibilityLabel={t("detail.share")}
              testID="share-poi-button"
            >
              <ShareIcon color="#1e40af" size={22} />
            </TouchableOpacity>
          </View>
          {externalNavError && (
            <Text style={styles.collectError} testID="navigate-error">
              {externalNavError}
            </Text>
          )}
          {shareError && (
            <Text style={styles.collectError} testID="share-error">
              {shareError}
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
          {reviewOpen && visitResult && (
            <View style={styles.reviewBox} testID="review-form">
              <Text style={styles.reviewTitle}>{t("detail.reviewPrompt")}</Text>
              <View style={styles.starRow} accessibilityRole="radiogroup">
                {[1, 2, 3, 4, 5].map((star) => (
                  <TouchableOpacity
                    key={star}
                    style={[
                      styles.starButton,
                      reviewRating >= star && styles.starButtonActive,
                    ]}
                    accessibilityRole="radio"
                    accessibilityLabel={t("detail.reviewStarLabel", { stars: star })}
                    accessibilityState={{ checked: reviewRating === star }}
                    testID={`review-star-${star}`}
                    onPress={() => setReviewRating(star)}
                  >
                    <Text
                      style={[
                        styles.starText,
                        reviewRating >= star && styles.starTextActive,
                      ]}
                    >
                      ★
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.reviewTransportLabel}>{t("detail.reviewTransport")}</Text>
              <View style={styles.transportRow} accessibilityRole="radiogroup">
                {TRANSPORT_MODES.map(({ value, emoji, labelKey }) => (
                  <TouchableOpacity
                    key={value}
                    style={[
                      styles.transportButton,
                      reviewTransport === value && styles.transportButtonActive,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: reviewTransport === value }}
                    testID={`review-transport-${value}`}
                    onPress={() =>
                      setReviewTransport((current) => (current === value ? null : value))
                    }
                  >
                    <Text style={styles.transportText}>
                      {emoji} {t(labelKey)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={styles.reviewPhotos}>
                <Text style={styles.reviewTransportLabel}>
                  {t("detail.reviewPhotos")} ({reviewPhotos.length}/{MAX_VISIT_PHOTOS})
                </Text>
                <View style={styles.reviewPhotoButtons}>
                  <TouchableOpacity
                    style={[
                      styles.addPhotosButton,
                      (reviewSaving || reviewPhotos.length >= MAX_VISIT_PHOTOS) &&
                        styles.collectButtonDisabled,
                    ]}
                    disabled={reviewSaving || reviewPhotos.length >= MAX_VISIT_PHOTOS}
                    onPress={() => void handlePickVisitPhotos()}
                    accessibilityRole="button"
                    testID="review-photos-input"
                  >
                    <Text style={styles.addPhotosText}>{t("detail.addPhotos")}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.addPhotosButton,
                      (reviewSaving || reviewPhotos.length >= MAX_VISIT_PHOTOS) &&
                        styles.collectButtonDisabled,
                    ]}
                    disabled={reviewSaving || reviewPhotos.length >= MAX_VISIT_PHOTOS}
                    onPress={() => void handleTakeVisitPhoto()}
                    accessibilityRole="button"
                    testID="take-visit-photo-button"
                  >
                    <Text style={styles.addPhotosText}>{t("detail.useCamera")}</Text>
                  </TouchableOpacity>
                </View>
                {photoError && (
                  <Text style={styles.collectError} testID="review-photo-error">
                    {photoError}
                  </Text>
                )}
                {reviewPhotos.length > 0 && (
                  <View style={styles.reviewPhotoList}>
                    {reviewPhotos.map((photo, index) => (
                      <View
                        key={`${index}-${photo.preview_uri}`}
                        style={styles.reviewPhotoItem}
                        testID={`review-photo-preview-${index}`}
                      >
                        <Image source={{ uri: photo.preview_uri }} style={styles.reviewPhotoImage} />
                        <TouchableOpacity
                          style={styles.reviewPhotoRemove}
                          accessibilityRole="button"
                          accessibilityLabel={t("detail.removePhoto")}
                          testID={`review-photo-remove-${index}`}
                          onPress={() =>
                            setReviewPhotos((current) =>
                              current.filter((_, itemIndex) => itemIndex !== index),
                            )
                          }
                        >
                          <Text style={styles.reviewPhotoRemoveText}>×</Text>
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                )}
              </View>
              <TextInput
                style={styles.reviewInput}
                placeholder={t("detail.reviewComment")}
                maxLength={500}
                multiline
                value={reviewComment}
                onChangeText={setReviewComment}
                testID="review-comment"
              />
              <View style={styles.reviewActions}>
                <TouchableOpacity
                  style={[
                    styles.reviewSave,
                    (reviewRating < 1 || reviewSaving) && styles.collectButtonDisabled,
                  ]}
                  disabled={reviewRating < 1 || reviewSaving}
                  onPress={() => void handleSaveReview()}
                  testID="review-save"
                >
                  <Text style={styles.collectText}>{t("detail.reviewSave")}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.reviewSkip}
                  disabled={reviewSaving}
                  onPress={() => {
                    setReviewOpen(false);
                    setReviewMsg(null);
                  }}
                  testID="review-skip"
                >
                  <Text style={styles.detailClose}>{t("detail.reviewSkip")}</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
          {reviewMsg && (
            <Text style={styles.collectOk} testID="review-msg">
              {reviewMsg}
            </Text>
          )}
          <TouchableOpacity
            style={styles.visitLogButton}
            testID="open-visit-log"
            accessibilityRole="button"
            onPress={() => setVisitLogOpen(true)}
          >
            <Text style={styles.visitLogButtonText}>
              {book
                ? t("detail.bookOpen", { count: book.visit_count })
                : bookLoading
                  ? t("common.loading")
                  : t("detail.bookTitle")}
            </Text>
          </TouchableOpacity>
          {!userLocation && !selectedCollected && (
            <Text style={styles.collectHint} testID="collect-hint">
              {t("detail.locateToEnable")}
            </Text>
          )}
          <TouchableOpacity onPress={closeDetail} accessibilityRole="button">
            <Text style={styles.detailClose}>{t("map.close")}</Text>
          </TouchableOpacity>
          </ScrollView>
        </Animated.View>
        <Modal
          visible={visitLogOpen}
          transparent
          animationType="slide"
          onRequestClose={() => setVisitLogOpen(false)}
          testID="visit-log-screen"
        >
          <View style={styles.visitLogBackdrop}>
            <View style={styles.visitLogCard}>
              <View style={styles.visitLogHeader}>
                <Text style={styles.bookTitle}>{t("detail.bookTitle")}</Text>
                <TouchableOpacity
                  onPress={() => setVisitLogOpen(false)}
                  testID="visit-log-close"
                  accessibilityRole="button"
                >
                  <Text style={styles.detailClose}>{t("map.close")}</Text>
                </TouchableOpacity>
              </View>
              <ScrollView
                style={styles.visitLogScroll}
                contentContainerStyle={styles.visitLogContent}
              >
                <View style={styles.bookBox} testID="visit-book">
            {bookLoading && (
              <Text style={styles.detailMeta}>{t("common.loading")}</Text>
            )}
            {book && (
              <>
                <Text style={styles.detailMeta} testID="visit-book-count">
                  {t("detail.bookCount", { count: book.visit_count })}
                </Text>
                {book.last_visit_at && (
                  <Text style={styles.detailMeta} testID="visit-book-last">
                    {t("detail.bookLastVisit", {
                      date: formatCooldownDate(book.last_visit_at, locale),
                    })}
                  </Text>
                )}
                {book.entries === undefined ? (
                  <Text style={styles.detailMeta} testID="visit-book-login">
                    {t("detail.bookLoginHint")}
                  </Text>
                ) : book.entries.length === 0 ? (
                  <Text style={styles.detailMeta}>{t("detail.bookEmpty")}</Text>
                ) : (
                  <>
                    {book.average_rating != null && (
                      <Text style={styles.bookAverage} testID="visit-book-average">
                        {t("detail.bookAverage", {
                          avg: book.average_rating,
                          count: book.rating_count ?? 0,
                        })}
                      </Text>
                    )}
                    {book.entries.map((entry) => (
                      <View
                        key={entry.visit_id}
                        style={styles.bookEntry}
                        testID={`visit-entry-${entry.visit_id}`}
                      >
                        <Text style={styles.bookEntryName}>
                          {entry.display_name}
                          {entry.is_mine ? ` - ${t("detail.reviewMine")}` : ""}
                        </Text>
                        {entry.rating != null && (
                          <Text style={styles.bookStars}>
                            {"★".repeat(entry.rating)}
                            {"☆".repeat(5 - entry.rating)}
                          </Text>
                        )}
                        {entry.transport && (() => {
                          const mode = TRANSPORT_MODES.find(
                            (item) => item.value === entry.transport,
                          );
                          if (!mode) return null;
                          return (
                            <Text
                              style={styles.bookTransport}
                              testID={`visit-book-transport-${entry.visit_id}`}
                            >
                              {mode.emoji} {t(mode.labelKey)}
                            </Text>
                          );
                        })()}
                        {entry.comment && (
                          <Text style={styles.detailMeta}>{entry.comment}</Text>
                        )}
                        {entry.photos && entry.photos.length > 0 && (
                          <View style={styles.bookPhotos}>
                            {entry.photos.map((photo) => (
                              <TouchableOpacity
                                key={photo.id}
                                style={styles.bookPhoto}
                                accessibilityRole="button"
                                accessibilityLabel={t("detail.visitPhotos")}
                                testID={`visit-photo-${photo.id}`}
                                onPress={() => void Linking.openURL(visitPhotoUrl(photo.id))}
                              >
                                <Image
                                  source={{ uri: visitPhotoUrl(photo.id) }}
                                  style={styles.bookPhotoImage}
                                />
                              </TouchableOpacity>
                            ))}
                          </View>
                        )}
                      </View>
                    ))}
                  </>
                )}
              </>
            )}
          </View>
              </ScrollView>
            </View>
          </View>
        </Modal>
        </>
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
  webview: { flex: 1, backgroundColor: "#e5e7eb" },
  mapErrorBox: {
    position: "absolute",
    top: 56,
    left: 12,
    right: 12,
    backgroundColor: "#fef2f2",
    padding: 8,
    borderRadius: 8,
  },
  mapStatusBadges: {
    position: "absolute",
    top: 56,
    left: 12,
    alignItems: "flex-start",
    gap: 6,
  },
  accuracyBadge: {
    backgroundColor: "rgba(255,255,255,0.95)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  accuracyText: { fontSize: 12, color: "#334155" },
  azimuthBadge: {
    backgroundColor: "rgba(255,255,255,0.95)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  azimuthText: { fontSize: 12, color: "#334155", fontWeight: "600" },
  navHud: {
    position: "absolute",
    top: 112,
    left: 12,
    right: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "rgba(255,255,255,0.97)",
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    elevation: 4,
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    zIndex: 11,
  },
  navHudArrowWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#dbeafe",
    alignItems: "center",
    justifyContent: "center",
  },
  navHudArrow: { fontSize: 24, lineHeight: 28, color: "#1e40af", fontWeight: "700" },
  navHudText: { flex: 1 },
  navHudName: { fontSize: 13, fontWeight: "700", color: "#0f172a" },
  navHudDistance: { fontSize: 15, fontWeight: "700", color: "#1e40af", marginTop: 2 },
  navHudError: { fontSize: 11, color: "#b91c1c", marginTop: 2 },
  navHudStop: {
    backgroundColor: "#fee2e2",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  navHudStopText: { color: "#b91c1c", fontWeight: "700", fontSize: 12 },
  navActions: { flexDirection: "row", gap: 8, marginTop: 10 },
  navActionButton: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#1e40af",
    backgroundColor: "#eff6ff",
    alignItems: "center",
  },
  navActionText: {
    color: "#1e40af",
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
  },
  shareIconButton: {
    width: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#1e40af",
    backgroundColor: "#eff6ff",
    alignItems: "center",
    justifyContent: "center",
  },
  locateButton: {
    position: "absolute",
    right: 12,
    bottom: 16,
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    elevation: 3,
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  locateButtonRaised: { bottom: 220 },
  locateButtonActive: { backgroundColor: "#1e40af" },
  rotateMapButton: {
    position: "absolute",
    right: 70,
    bottom: 16,
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
    elevation: 3,
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  rotateMapButtonActive: { backgroundColor: "#1e40af" },
  rotateGlyph: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  compassArrowUp: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderBottomWidth: 11,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderBottomColor: "#1e40af",
  },
  compassArrowUpActive: { borderBottomColor: "#fff" },
  compassArrowDown: {
    width: 0,
    height: 0,
    borderLeftWidth: 5,
    borderRightWidth: 5,
    borderTopWidth: 11,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderTopColor: "#94a3b8",
  },
  compassArrowDownActive: { borderTopColor: "rgba(255,255,255,0.55)" },
  locateGlyph: {
    width: 26,
    height: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  locateGlyphBusy: { opacity: 0.45 },
  locateRing: {
    position: "absolute",
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: "#1e40af",
  },
  locateDot: {
    position: "absolute",
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: "#1e40af",
  },
  locateTick: {
    position: "absolute",
    backgroundColor: "#1e40af",
    borderRadius: 1,
  },
  locateTickTop: { width: 2, height: 5, top: 0, left: 12 },
  locateTickBottom: { width: 2, height: 5, bottom: 0, left: 12 },
  locateTickLeft: { width: 5, height: 2, left: 0, top: 12 },
  locateTickRight: { width: 5, height: 2, right: 0, top: 12 },
  locateRingActive: { borderColor: "#fff" },
  locateDotActive: { backgroundColor: "#fff" },
  locateTickActive: { backgroundColor: "#fff" },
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
    maxHeight: "78%",
    backgroundColor: "#fff",
    padding: 12,
    borderRadius: 12,
    elevation: 3,
  },
  detailScroll: { flexGrow: 0 },
  reviewBox: {
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#bfdbfe",
    backgroundColor: "#eff6ff",
  },
  reviewTitle: { fontWeight: "700", color: "#1e3a8a" },
  starRow: { flexDirection: "row", gap: 4, marginTop: 6 },
  starButton: {
    width: 44,
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
  },
  starButtonActive: { borderColor: "#f59e0b", backgroundColor: "#fffbeb" },
  starText: { fontSize: 22, color: "#94a3b8" },
  starTextActive: { color: "#f59e0b" },
  reviewInput: {
    marginTop: 8,
    minHeight: 64,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: "#fff",
    color: "#0f172a",
  },
  reviewTransportLabel: { fontSize: 12, fontWeight: "700", color: "#64748b", marginTop: 8 },
  transportRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 4 },
  transportButton: {
    paddingVertical: 6,
    paddingHorizontal: 9,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#fff",
  },
  transportButtonActive: { borderColor: "#1e40af", backgroundColor: "#dbeafe" },
  transportText: { fontSize: 12, color: "#334155", fontWeight: "600" },
  reviewPhotos: { marginTop: 4 },
  reviewPhotoButtons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  addPhotosButton: {
    alignSelf: "flex-start",
    marginTop: 4,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc",
  },
  addPhotosText: { fontSize: 13, fontWeight: "600", color: "#1e40af" },
  reviewPhotoList: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  reviewPhotoItem: {
    width: 72,
    height: 72,
    borderRadius: 8,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc",
  },
  reviewPhotoImage: { width: "100%", height: "100%" },
  reviewPhotoRemove: {
    position: "absolute",
    top: 2,
    right: 2,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(15, 23, 42, 0.78)",
  },
  reviewPhotoRemoveText: { color: "#fff", fontSize: 15, lineHeight: 18, fontWeight: "700" },
  reviewActions: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 8 },
  reviewSave: {
    backgroundColor: "#1e40af",
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  reviewSkip: { paddingVertical: 8 },
  bookBox: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#e2e8f0",
  },
  bookTitle: { fontSize: 15, fontWeight: "700", marginBottom: 4 },
  bookAverage: { fontSize: 13, fontWeight: "600", color: "#b45309", marginTop: 4 },
  bookEntry: {
    marginTop: 8,
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#e2e8f0",
    backgroundColor: "#f8fafc",
  },
  bookEntryName: { fontSize: 13, fontWeight: "600", color: "#0f172a" },
  bookStars: { fontSize: 13, color: "#f59e0b", marginTop: 2 },
  bookTransport: { fontSize: 12, color: "#1e40af", marginTop: 2, fontWeight: "600" },
  bookPhotos: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 },
  bookPhoto: {
    width: 56,
    height: 56,
    borderRadius: 6,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#e2e8f0",
  },
  bookPhotoImage: { width: "100%", height: "100%" },
  visitLogButton: {
    marginTop: 10,
    alignSelf: "flex-start",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc",
  },
  visitLogButtonText: { color: "#1e40af", fontSize: 13, fontWeight: "700" },
  visitLogBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    justifyContent: "flex-end",
  },
  visitLogCard: {
    maxHeight: "86%",
    backgroundColor: "#fff",
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 16,
  },
  visitLogHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  visitLogScroll: { marginTop: 8 },
  visitLogContent: { paddingBottom: 16 },
  detailName: { fontSize: 16, fontWeight: "600" },
  detailMeta: { fontSize: 13, color: "#475569", marginTop: 2 },
  detailPoints: { fontSize: 13, color: "#1e40af", marginTop: 2, fontWeight: "600" },
  riverSprings: { gap: 6, marginTop: 8 },
  riverSpringsLabel: { fontSize: 12, fontWeight: "700", color: "#64748b" },
  riverSpringLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc",
  },
  riverSpringLinkText: { flex: 1, fontSize: 13, fontWeight: "600", color: "#1e40af" },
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
