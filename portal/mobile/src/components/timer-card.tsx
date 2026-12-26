import { Pressable, StyleSheet, Text, View } from "react-native";
import type { FocusSettings } from "atlas-focus/types";
import type { FocusState } from "@/lib/focus";
import { formatClock, modeLabel, remainingMs } from "@/lib/timer-engine";
import { useTheme } from "@/lib/theme";
import { useTimer } from "@/lib/use-timer";

type Props = { settings: FocusSettings; onSaved: (state: FocusState) => void; onSignedOut: () => void };

export function TimerCard({ settings, onSaved, onSignedOut }: Props) {
  const t = useTheme();
  const { snap, now, banner, waiting, alertsOff, toggle, reset, complete, choose } = useTimer(settings, onSaved, onSignedOut);
  if (!snap) return null;

  const focus = snap.mode === "focus";
  const startLabel = snap.status === "running" ? "Pause" : snap.status === "paused" ? "Resume" : "Start";
  const rounds = Math.min(snap.round, settings.rounds_per_cycle);
  const showFinish = snap.status !== "idle" && (focus || snap.status === "running");

  return (
    <View style={[s.card, { borderColor: t.line }]}>
      <Text style={[s.mode, { color: t.muted }]}>{modeLabel(snap.mode)} · round {Math.min(rounds + (focus ? 1 : 0), settings.rounds_per_cycle)} of {settings.rounds_per_cycle}</Text>
      <Text style={[s.clock, { color: t.fg }]} accessibilityRole="timer">{formatClock(remainingMs(snap, now))}</Text>

      {focus && snap.status === "idle" && (
        <View style={s.chips}>
          {settings.categories.map(name => (
            <Pressable key={name} onPress={() => choose(name)} accessibilityRole="button" accessibilityState={{ selected: name === snap.category }}
              style={[s.chip, { borderColor: name === snap.category ? t.accent : t.line }]}>
              <Text style={{ color: name === snap.category ? t.accent : t.muted, fontSize: 14 }}>{name}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {focus && snap.status !== "idle" && <Text style={{ color: t.muted }}>{snap.category}</Text>}

      <View style={s.row}>
        <Pressable accessibilityRole="button" onPress={toggle} style={[s.primary, { backgroundColor: t.accent }]}>
          <Text style={s.primaryText}>{startLabel}</Text>
        </Pressable>
        {snap.status !== "idle" && (
          <Pressable accessibilityRole="button" onPress={reset} style={[s.secondary, { borderColor: t.line }]}>
            <Text style={{ color: t.fg, fontWeight: "600" }}>Reset</Text>
          </Pressable>
        )}
        {showFinish && (
          <Pressable accessibilityRole="button" onPress={complete} style={[s.secondary, { borderColor: t.line }]}>
            <Text style={{ color: t.fg, fontWeight: "600" }}>{focus ? "Finish" : "Skip"}</Text>
          </Pressable>
        )}
      </View>

      {banner && <Text style={{ color: t.accent }}>{banner}</Text>}
      {alertsOff && <Text style={{ color: t.muted, fontSize: 13 }}>Notifications are off, so you won't be alerted when time is up. Enable them in Settings.</Text>}
      {waiting > 0 && <Text style={{ color: t.muted, fontSize: 13 }}>{waiting} session{waiting === 1 ? "" : "s"} waiting to sync</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 16, gap: 12 },
  mode: { fontSize: 13, textTransform: "uppercase", letterSpacing: 0.8 },
  clock: { fontSize: 72, fontWeight: "200", fontVariant: ["tabular-nums"] },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 36, paddingHorizontal: 12, borderWidth: 1, borderRadius: 18, justifyContent: "center" },
  row: { flexDirection: "row", gap: 8 },
  primary: { flex: 1, minHeight: 48, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  primaryText: { color: "#fff", fontSize: 17, fontWeight: "600" },
  secondary: { minHeight: 48, paddingHorizontal: 16, borderWidth: 1, borderRadius: 12, alignItems: "center", justifyContent: "center" }
});
