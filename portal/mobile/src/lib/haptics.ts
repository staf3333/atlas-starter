import * as Haptics from "expo-haptics";

const play = (effect: () => Promise<void>) => { void effect().catch(() => undefined); };

/** Small physical confirmations. They never throw, and simply do nothing where haptics are unavailable (the simulator, older devices). */
export const haptic = {
  tick: () => play(() => Haptics.selectionAsync()),
  light: () => play(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  medium: () => play(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  success: () => play(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  warning: () => play(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning))
};
