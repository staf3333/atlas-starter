# Atlas mobile (iOS)

Expo + React Native + TypeScript client for Atlas. It talks to the `/api/native/*` routes in `portal/web`
using a device token, never Easy Auth cookies. Only Focus is wired so far.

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
