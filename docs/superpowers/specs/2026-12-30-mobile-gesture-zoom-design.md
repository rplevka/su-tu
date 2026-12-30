# Mobile continuous gesture zoom design

## Intent

Remove the visible integer zoom steps during Android Leaflet pinch and double-tap-hold slide gestures. Gestures should move through fractional zoom continuously, keep existing tiles visible while the next tile level loads, and crossfade new tiles in. The +/- buttons and zoom slider remain short animated integer-step controls.

## Scope and non-goals

- Touch only the Android WebView Leaflet HTML in `apps/mobile/src/lib/leafletMap.ts` and its tests.
- Web MapLibre already has continuous zoom and stays unchanged.
- No tile provider, map style, or native map replacement.

## Behavior

- Set Leaflet `zoomSnap: 0`, keeping `zoomAnimation: true` and `fadeAnimation: true`.
- Native two-finger pinch keeps fractional zoom on touch end instead of snapping.
- Double-tap-hold slide maps finger movement continuously to fractional zoom using a requestAnimationFrame-throttled Leaflet `_move` call with `{ pinch: true, round: false }` so tile levels scale smoothly, retain old tiles, and fade new tiles over Leaflet's 200 ms fade.
- Slide release settles through Leaflet `_animateZoom` without snapping to an integer.
- +/- buttons target the next/previous integer zoom level from any fractional zoom with a 0.2 s animation; slider targets an integer level with a 0.18 s animation and displays rounded zoom.
- Preserve gesture capture, hold timer, drag release, click suppression, zoom limits, two-finger measurement lock, and follow-mode behavior.

## Verification

- Mobile tests cover fractional pinch/slide code, old tile retention/fade options, integer control steps, limits, and gesture cleanup.
- Run mobile tests, typecheck, lint, and rebuild the Android release APK.
