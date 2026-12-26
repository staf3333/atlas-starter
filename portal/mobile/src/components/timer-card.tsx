import { StyleSheet, View } from "react-native";
import { Text } from "@/components/text";
import { Button, Card, Chip, Eyebrow, Headline } from "@/components/ui";
import { formatClock, modeLabel, remainingMs } from "@/lib/timer-engine";
import { useFocusStore } from "@/stores";
import { space, useTheme } from "@/theme";

/** The running timer. It lives in the app-level Focus store, so this card is just a view of it. */
export function TimerCard() {
  const t = useTheme();
  const { state, timer } = useFocusStore();
  const { snap, now, banner, waiting, alertsOff, toggle, reset, complete, choose } = timer;
  const settings = state?.data.settings;
  if (!snap || !settings) return null;

  const focus = snap.mode === "focus";
  const startLabel = snap.status === "running" ? "Pause" : snap.status === "paused" ? "Resume" : "Start";
  const rounds = Math.min(snap.round, settings.rounds_per_cycle);
  const showFinish = snap.status !== "idle" && (focus || snap.status === "running");

  return (
    <Card style={{ gap: space.md }}>
      <Eyebrow>{modeLabel(snap.mode)} · round {Math.min(rounds + (focus ? 1 : 0), settings.rounds_per_cycle)} of {settings.rounds_per_cycle}</Eyebrow>
      <View accessibilityRole="timer"><Headline size={64}>{formatClock(remainingMs(snap, now))}</Headline></View>

      {focus && snap.status === "idle" && (
        <View style={s.chips}>
          {settings.categories.map(name => <Chip key={name} label={name} selected={name === snap.category} onPress={() => choose(name)} />)}
        </View>
      )}
      {focus && snap.status !== "idle" && <Text style={{ color: t.inkSecondary, fontSize: 14 }}>{snap.category}</Text>}

      <View style={s.row}>
        <View style={{ flex: 1 }}><Button label={startLabel} onPress={toggle} /></View>
        {snap.status !== "idle" && <Button variant="secondary" label="Reset" onPress={reset} />}
        {showFinish && <Button variant="secondary" label={focus ? "Finish" : "Skip"} onPress={complete} />}
      </View>

      {banner && <Text style={{ color: t.accent, fontSize: 14 }}>{banner}</Text>}
      {alertsOff && <Text style={{ color: t.inkMuted, fontSize: 13 }}>Notifications are off, so you won't be alerted when time is up. Enable them in Settings.</Text>}
      {waiting > 0 && <Text mono style={{ color: t.inkMuted, fontSize: 12 }}>{waiting} session{waiting === 1 ? "" : "s"} waiting to sync</Text>}
    </Card>
  );
}

const s = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  row: { flexDirection: "row", gap: 8 }
});
