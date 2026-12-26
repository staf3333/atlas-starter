import { useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { router } from "expo-router";
import { Text } from "@/components/text";
import { TimerCard } from "@/components/timer-card";
import { Button, Card, Eyebrow, Headline, Meter, Notice, Num, Screen, ScreenHeader, Section } from "@/components/ui";
import { todayMinutes, type FocusState } from "@/lib/focus";
import { useFocusStore } from "@/stores";
import { space, useTheme } from "@/theme";

export default function Home() {
  const t = useTheme();
  const { state, loading, offline, refresh, log } = useFocusStore();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const logManual = async (current: FocusState) => {
    setBusy(true); setFailed(false);
    const ok = await log(25, current.data.settings.categories[0] ?? "Study");
    setFailed(!ok);
    setBusy(false);
  };

  const settingsLink = (
    <Pressable accessibilityRole="button" accessibilityLabel="Settings" onPress={() => router.push("/settings")} style={{ minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "flex-end" }}>
      <Text style={{ color: t.accent, fontSize: 14, fontWeight: "600" }}>Settings</Text>
    </Pressable>
  );

  return (
    <Screen>
      <ScreenHeader title="Focus" right={settingsLink} />
      {!state && loading && <ActivityIndicator color={t.accent} />}
      {!state && !loading && offline && <>
        <Notice tone="bad">Could not reach the Atlas server.</Notice>
        <Button label="Retry" onPress={refresh} />
      </>}
      {state && (() => {
        const done = todayMinutes(state.data.sessions), goal = state.data.settings.daily_goal_minutes;
        return <>
          <Card>
            <Eyebrow>Today</Eyebrow>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
              <Headline>{done}</Headline>
              <Num size={16} color={t.inkMuted}>/ {goal} min</Num>
            </View>
            <Meter fraction={goal > 0 ? done / goal : 0} color={done >= goal ? t.positive : t.signal} />
          </Card>
          <TimerCard />
          <Button variant="secondary" label={failed ? "Save failed, retry" : "Log 25 min manually"} onPress={() => logManual(state)} disabled={busy} />
          <Section title="Recent">
            {state.data.sessions.slice(0, 5).map(x => (
              <View key={x.id} style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: t.border, gap: space.md }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: t.ink, fontSize: 15 }}>{x.category}</Text>
                  <Text mono style={{ color: t.inkMuted, fontSize: 12 }}>{x.date}</Text>
                </View>
                <Num>{x.duration_minutes} min</Num>
              </View>
            ))}
          </Section>
        </>;
      })()}
    </Screen>
  );
}
