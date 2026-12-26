import AsyncStorage from "@react-native-async-storage/async-storage";
import { parseTimerSnapshot } from "atlas-focus/timer";
import type { FocusOp, TimerSnapshot } from "atlas-focus/types";
import { parseQueue } from "./pending";
import { KEYS } from "./storage-keys";

const TIMER = KEYS.focus.timer;
const PENDING = KEYS.focus.pending;
const NOTIFICATION = KEYS.focus.notification;

/** Same keys and shapes as the web app's localStorage, so the formats stay interchangeable. */
export const timerStore = {
  async snapshot(): Promise<TimerSnapshot | null> { return parseTimerSnapshot(await AsyncStorage.getItem(TIMER)); },
  saveSnapshot: (snap: TimerSnapshot) => AsyncStorage.setItem(TIMER, JSON.stringify(snap)),
  async pending(): Promise<FocusOp[]> { return parseQueue<FocusOp>(await AsyncStorage.getItem(PENDING)); },
  savePending: (ops: FocusOp[]) => (ops.length ? AsyncStorage.setItem(PENDING, JSON.stringify(ops)) : AsyncStorage.removeItem(PENDING)),
  notificationId: () => AsyncStorage.getItem(NOTIFICATION),
  saveNotificationId: (id: string | null) => (id ? AsyncStorage.setItem(NOTIFICATION, id) : AsyncStorage.removeItem(NOTIFICATION))
};
