# su-tu mobile

Expo RN (§9.3). Managed workflow, `expo-location` foreground, `expo-secure-store` for refresh token.

```bash
pnpm install --frozen-lockfile
pnpm --filter @su-tu/mobile dev # expo start
```

Permissions: `NSLocationWhenInUseUsageDescription` — no background tracking (§9.3, §12).

Share `packages/shared` for Zod schemas + `haversine` optimistic UI before server check (§9.3).
