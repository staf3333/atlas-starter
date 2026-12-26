# Atlas mobile (iOS)

Expo + React Native + TypeScript client for Atlas. It talks to the `/api/native/*` routes in `portal/web`
using a device token, never Easy Auth cookies. Only Focus is wired so far.

## Focus timer

The phase logic (rounds, long breaks, recovery after the app is killed, daily rollover) is the web app's own
`portal/web/lib/focus/timer.ts`, shared through Metro as `atlas-focus/*`. Start/pause/reset live in
`src/lib/timer-engine.ts` because the web keeps them inside a React component.

- **Alerts:** starting a timer schedules one local notification for its end time with the OS, so it fires with the app
  suspended or killed. Pausing, resetting or finishing replaces it. Permission is requested on the first Start.
- **Persistence:** the timer is stored in AsyncStorage under the web app's keys. On launch and on returning to the app,
  a phase that ended in the meantime is completed and its session saved.
- **Offline:** finished sessions go into a pending queue and are resent until the server accepts them (the server
  dedupes by `request_id`).

## Run it against the local demo (simulator)

```sh
# terminal 1: the demo server, with native pairing enabled (the secret is any 32+ character string)
cd portal/web && ATLAS_NATIVE_SECRET=$(printf 'n%.0s' {1..40}) npm run dev

# terminal 2
cd portal/mobile && npm install && npm run ios
```

First launch shows **Sign in**: it opens `/native/enroll` in the system web-auth sheet, receives a one-time
`atlas://auth?code=…`, and trades it (with a PKCE verifier) for a 30-day token kept in the iOS Keychain.

Local mode only accepts loopback, so it works in the simulator but not on a physical device. For a device or a
hosted server, set `EXPO_PUBLIC_ATLAS_ORIGIN=https://<your-atlas-host>`.

## Tests

`npm test` checks the app's PKCE and Focus payloads against the real server code in `portal/web/lib`.

## Before shipping

- `ios.bundleIdentifier` (`app.atlas.mobile`) and the icon are placeholders.
- Hosted use needs `ATLAS_NATIVE_SECRET` on the server and `/api/native/*` excluded from Easy Auth (see `infra/atlas/main.bicep`).
