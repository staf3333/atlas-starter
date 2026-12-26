import { router } from "expo-router";
import { View } from "react-native";
import { Text } from "@/components/text";
import { Button, Card, Eyebrow, Headline, Meter, Num } from "@/components/ui";
import { todayMinutes } from "@/lib/focus";
import { formatClock, modeLabel, remainingMs } from "@/lib/timer-engine";
import { useFocusStore } from "@/stores";
import { space, useTheme } from "@/theme";

/** The timer and today's focus minutes, always one tap from Start. The timer is the shared one, so this is the same clock as Focus. */
export function NowCard() {
  const t = useTheme();
  const { state, timer } = useFocusStore();
  const { snap, now, toggle } = timer;
  if (!state || !snap) {
    return <Card><Eyebrow>Now</Eyebrow><Text style={{ color: t.inkMuted, fontSize: 14 }}>{state === null ? "Loading Focus…" : "Getting the timer ready…"}</Text></Card>;
  }
  const settings = state.data.settings;
  const done = todayMinutes(state.data.sessions), goal = settings.daily_goal_minutes;
  const running = snap.status === "running", paused = snap.status === "paused";
  const round = Math.min(Math.min(snap.round, settings.rounds_per_cycle) + (snap.mode === "focus" ? 1 : 0), settings.rounds_per_cycle);
  return (
    <Card style={{ gap: space.md }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Eyebrow>{modeLabel(snap.mode)} · round {round} of {settings.rounds_per_cycle}</Eyebrow>
        <Text mono style={{ color: running ? t.positive : t.inkMuted, fontSize: 11, fontWeight: "600", textTransform: "uppercase" }}>{running ? "Running" : paused ? "Paused" : "Ready"}</Text>
      </View>
      <View accessibilityRole="timer"><Headline size={52}>{formatClock(remainingMs(snap, now))}</Headline></View>
      <View style={{ flexDirection: "row", gap: space.sm }}>
        <View style={{ flex: 1 }}><Button label={running ? "Pause" : paused ? "Resume" : "Start"} onPress={toggle} /></View>
        <Button variant="secondary" label="Open Focus" onPress={() => router.push("/focus")} />
      </View>
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Text style={{ color: t.inkSecondary, fontSize: 13 }}>Today</Text>
          <Num size={12} color={t.ink}>{done} / {goal} min</Num>
        </View>
        <Meter fraction={goal > 0 ? done / goal : 0} color={done >= goal ? t.positive : t.signal} height={10} />
      </View>
    </Card>
  );
}
