import AsyncStorage from "@react-native-async-storage/async-storage";
import { parseTimerSnapshot } from "atlas-focus/timer";
import type { FocusOp, TimerSnapshot } from "atlas-focus/types";
import { parseQueue } from "./pending";

const TIMER = "atlas.focus.timer.v1";
const PENDING = "atlas.focus.pendingOps.v1";
const NOTIFICATION = "atlas.focus.notification.v1";

/** Same keys and shapes as the web app's localStorage, so the formats stay interchangeable. */
export const timerStore = {
  async snapshot(): Promise<TimerSnapshot | null> { return parseTimerSnapshot(await AsyncStorage.getItem(TIMER)); },
  saveSnapshot: (snap: TimerSnapshot) => AsyncStorage.setItem(TIMER, JSON.stringify(snap)),
  async pending(): Promise<FocusOp[]> { return parseQueue<FocusOp>(await AsyncStorage.getItem(PENDING)); },
  savePending: (ops: FocusOp[]) => (ops.length ? AsyncStorage.setItem(PENDING, JSON.stringify(ops)) : AsyncStorage.removeItem(PENDING)),
  notificationId: () => AsyncStorage.getItem(NOTIFICATION),
  saveNotificationId: (id: string | null) => (id ? AsyncStorage.setItem(NOTIFICATION, id) : AsyncStorage.removeItem(NOTIFICATION))
};
