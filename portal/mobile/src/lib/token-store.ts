import * as SecureStore from "expo-secure-store";

const TOKEN = "atlas.device-token";
const EXPIRES = "atlas.device-token-expires";

/** iOS Keychain. Items are readable only while the device is unlocked and never leave this device. */
/** Development builds only: lets the simulator skip the sign-in sheet with a token the server issued. */
const devToken = __DEV__ ? process.env.EXPO_PUBLIC_DEV_TOKEN : undefined;

const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export const tokenStore = {
  async save(token: string, expiresAt: number) {
    await SecureStore.setItemAsync(TOKEN, token, options);
    await SecureStore.setItemAsync(EXPIRES, String(expiresAt), options);
  },
  async token(now = Date.now() / 1000): Promise<string | null> {
    if (devToken) return devToken;
    const token = await SecureStore.getItemAsync(TOKEN, options);
    const expires = Number(await SecureStore.getItemAsync(EXPIRES, options));
    return token && expires > now ? token : null;
  },
  /** When the stored token stops working (seconds since the epoch), or null when there is none. */
  async expiresAt(): Promise<number | null> {
    const expires = Number(await SecureStore.getItemAsync(EXPIRES, options));
    return Number.isFinite(expires) && expires > 0 ? expires : null;
  },
  async clear() {
    await SecureStore.deleteItemAsync(TOKEN, options);
    await SecureStore.deleteItemAsync(EXPIRES, options);
  }
};
