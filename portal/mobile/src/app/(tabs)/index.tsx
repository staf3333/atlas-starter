import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { router } from "expo-router";
import { Text } from "@/components/text";
import { TimerCard } from "@/components/timer-card";
import { Button, Card, Eyebrow, Headline, Meter, Notice, Num, Screen, ScreenHeader, Section } from "@/components/ui";
import { AuthError } from "@/lib/api";
import { loadFocus, logSession, todayMinutes, type FocusState } from "@/lib/focus";
import { useSession } from "@/lib/session";
import { space, useTheme } from "@/theme";

type View_ = { kind: "loading" } | { kind: "offline" } | { kind: "focus"; state: FocusState };

export default function Home() {
  const t = useTheme();
  const { signedOut } = useSession();
  const [view, setView] = useState<View_>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async () => {
    try { setView({ kind: "focus", state: await loadFocus() }); }
    catch (error) { if (error instanceof AuthError) signedOut(); else setView({ kind: "offline" }); }
  }, [signedOut]);
  useEffect(() => { void refresh(); }, [refresh]);

  const onSaved = useCallback((state: FocusState) => setView({ kind: "focus", state }), []);

  const log = async (state: FocusState) => {
    setBusy(true); setFailed(false);
    try { setView({ kind: "focus", state: await logSession(25, state.data.settings.categories[0] ?? "Study") }); }
    catch (error) { if (error instanceof AuthError) signedOut(); else setFailed(true); }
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
      {view.kind === "loading" && <ActivityIndicator color={t.accent} />}
      {view.kind === "offline" && <>
        <Notice tone="bad">Could not reach the Atlas server.</Notice>
        <Button label="Retry" onPress={refresh} />
      </>}
      {view.kind === "focus" && (() => {
        const done = todayMinutes(view.state.data.sessions), goal = view.state.data.settings.daily_goal_minutes;
        return <>
          <Card>
            <Eyebrow>Today</Eyebrow>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
              <Headline>{done}</Headline>
              <Num size={16} color={t.inkMuted}>/ {goal} min</Num>
            </View>
            <Meter fraction={goal > 0 ? done / goal : 0} color={done >= goal ? t.positive : t.signal} />
          </Card>
          <TimerCard settings={view.state.data.settings} onSaved={onSaved} onSignedOut={signedOut} />
          <Button variant="secondary" label={failed ? "Save failed, retry" : "Log 25 min manually"} onPress={() => log(view.state)} disabled={busy} />
          <Section title="Recent">
            {view.state.data.sessions.slice(0, 5).map(x => (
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
