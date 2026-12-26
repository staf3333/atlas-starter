import AsyncStorage from "@react-native-async-storage/async-storage";
import { CACHE_KEYS } from "./storage-keys";

/** Drops the saved copies of server data. Unsent changes, the timer and preferences are not touched. */
export const clearCaches = () => AsyncStorage.multiRemove([...CACHE_KEYS]);
