/** Atlas server the app talks to. Local demo mode is loopback-only, so it works in the simulator but not on a device. */
export const ORIGIN = (process.env.EXPO_PUBLIC_ATLAS_ORIGIN ?? "http://127.0.0.1:3000").replace(/\/+$/, "");
export const REDIRECT_URL = "atlas://auth";
