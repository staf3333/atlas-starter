import { router, usePathname } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "@/components/text";
import { haptic } from "@/lib/haptics";
import { formatClock, modeLabel, remainingMs } from "@/lib/timer-engine";
import { useFocusStore } from "@/stores";
import { radius, space, TOUCH, useTheme } from "@/theme";

export const MINI_TIMER_HEIGHT = 56;

/** True while a session is running or paused and the Focus screen itself is not the one showing. */
export function useMiniTimerVisible(): boolean {
  const { timer } = useFocusStore();
  const pathname = usePathname();
  return (timer.snap?.status === "running" || timer.snap?.status === "paused") && pathname !== "/focus";
}

/** A mini player for the focus timer: visible from every screen while it runs, one tap to Pause, one tap to open Focus. */
export function MiniTimer() {
  const t = useTheme();
  const { timer } = useFocusStore();
  const { snap, now, toggle } = timer;
  if (!snap) return null;
  const running = snap.status === "running";
  return (
    <View pointerEvents="box-none" style={s.wrap}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${modeLabel(snap.mode)} timer, ${formatClock(remainingMs(snap, now))} left. Open Focus`}
        onPress={() => router.push("/focus")}
        style={[s.pill, { backgroundColor: t.surfaceRaised, borderColor: running ? t.signalBorder : t.borderStrong }]}>
        <View style={[s.dot, { backgroundColor: running ? t.signal : t.inkMuted }]} />
        <View style={{ flex: 1 }}>
          <Text mono style={{ color: t.inkMuted, fontSize: 11, textTransform: "uppercase", letterSpacing: 1 }}>{modeLabel(snap.mode)}{running ? "" : " · paused"}</Text>
          <Text mono style={{ color: t.ink, fontSize: 20, fontWeight: "600" }}>{formatClock(remainingMs(snap, now))}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={running ? "Pause timer" : "Resume timer"} hitSlop={8}
          onPress={() => { haptic.medium(); void toggle(); }}
          style={[s.button, { backgroundColor: t.accentSolid }]}>
          <Text style={{ color: "#fff", fontSize: 14, fontWeight: "600" }}>{running ? "Pause" : "Resume"}</Text>
        </Pressable>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: "absolute", left: space.md, right: space.md, bottom: space.sm },
  pill: { height: MINI_TIMER_HEIGHT - 4, flexDirection: "row", alignItems: "center", gap: space.md, paddingLeft: space.md, paddingRight: 6, borderWidth: 1, borderRadius: radius.md },
  dot: { width: 8, height: 8, borderRadius: 4 },
  button: { minHeight: TOUCH - 8, paddingHorizontal: 14, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" }
});
