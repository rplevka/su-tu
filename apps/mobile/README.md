# su-tu mobile

Expo RN (§9.3). Managed workflow, `expo-location` foreground, `expo-secure-store` for refresh token.

```bash
pnpm install --frozen-lockfile
pnpm --filter @su-tu/mobile dev # expo start
```

## Expo Go on iPhone or Android

1. Install Expo Go from the App Store or Play Store. On iPhone this needs a free Apple ID, not a paid Apple Developer account.
2. Put the phone on the same Wi-Fi as the dev machine.
3. Run `pnpm --filter @su-tu/mobile dev` and scan the QR code with Expo Go.
4. The app defaults to the public API at `https://su-tu.plevka.cz/api/v1`. For local development, set `EXPO_PUBLIC_API_URL=http://localhost:8000/api/v1` or enable the LAN preset with `EXPO_PUBLIC_USE_LAN_API=true` (uses `https://su-tu.lan.plevka.cz/api/v1`).

Expo Go runs the standard Expo modules and the map WebView. The custom Android compass module and the Android background-location session are not available there; iOS falls back to the foreground `expo-location` watcher and compass. Lock-screen navigation notifications require a native build. External navigation opens Apple Maps on iOS and `geo:` handlers on Android, with mapy.cz as the web fallback.

Permissions: `NSLocationWhenInUseUsageDescription` and photo library access on iOS; no background tracking in the base app (§9.3, §12). The standalone iOS build opts into background location for in-app navigation.

Mock location detection is on by default. Set
`EXPO_PUBLIC_DETECT_MOCK_LOCATION=false` for dev builds where GPS mocking
is used during testing.

## Android dev variant

`./plugins/withDevVariant` adds a `dev` Gradle build type via prebuild:
`assembleDev` produces package `cz.sutu.app.dev` with label `su-tu dev`,
a separate signing key (`plugins/dev.keystore`), and version suffix `-dev`.
It can be installed alongside the release `cz.sutu.app` build, which uses
`assembleRelease` and the default debug signing config.

Share `packages/shared` for Zod schemas + `haversine` optimistic UI before server check (§9.3).
