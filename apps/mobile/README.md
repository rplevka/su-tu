# su-tu mobile

Expo RN (§9.3). Managed workflow, `expo-location` foreground, `expo-secure-store` for refresh token.

```bash
pnpm install --frozen-lockfile
pnpm --filter @su-tu/mobile dev # expo start
```

Permissions: `NSLocationWhenInUseUsageDescription` - no background tracking (§9.3, §12).

Mock location detection is on by default. Set
`EXPO_PUBLIC_DETECT_MOCK_LOCATION=false` for dev builds where GPS mocking
is used during testing.

Share `packages/shared` for Zod schemas + `haversine` optimistic UI before server check (§9.3).
