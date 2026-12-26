import * as Notifications from "expo-notifications";

// A timer that ends while the app is open still gets its banner and sound.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false })
});

/** What iOS currently allows, without asking. */
export async function permissionStatus(): Promise<"granted" | "denied" | "undetermined"> {
  const current = await Notifications.getPermissionsAsync();
  return current.granted ? "granted" : current.canAskAgain ? "undetermined" : "denied";
}

/** Asks once; later calls just report the current answer. */
export async function ensurePermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;
  return (await Notifications.requestPermissionsAsync()).granted;
}

/** Schedules the end-of-phase alert with the OS, so it fires even if the app is suspended or killed. */
export function scheduleEnd(at: number, content: { title: string; body: string }): Promise<string> {
  return Notifications.scheduleNotificationAsync({
    content: { ...content, sound: true },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at }
  });
}

export const cancelScheduled = (id: string) => Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined);
