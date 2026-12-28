import { setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";

/**
 * MapLibre 6 resolves its worker relative to import.meta.url. Vite bundles the
 * library into an app asset, so the default sibling URL would 404 unless we
 * point MapLibre at the separately emitted worker asset.
 */
export function configureMaplibreWorker(): void {
  setWorkerUrl(workerUrl);
}
