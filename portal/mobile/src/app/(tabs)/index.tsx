import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AuthError } from "@/lib/api";
import { loadFocus, logSession, todayMinutes, type FocusState } from "@/lib/focus";
import { useTheme } from "@/lib/theme";
import { useSession } from "@/lib/session";
import { Button } from "@/components/ui";
import { TimerCard } from "@/components/timer-card";

type View_ = { kind: "loading" } | { kind: "offline" } | { kind: "focus"; state: FocusState };

export default function Home() {
  const theme = useTheme();
  const { signedOut, signIn } = useSession();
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

  const s = styles(theme);
  return (
    <SafeAreaView style={s.screen}>
      <ScrollView contentContainerStyle={s.content}>
        {view.kind === "loading" && <ActivityIndicator color={theme.accent} />}
        {view.kind === "offline" && (<>
          <Text style={s.title}>Atlas</Text>
          <Text style={s.error}>Could not reach the Atlas server.</Text>
          <Button label="Retry" onPress={refresh} />
        </>)}
        {view.kind === "focus" && (<>
          <Text style={s.title}>Focus</Text>
          <Text style={s.big}>{todayMinutes(view.state.data.sessions)} / {view.state.data.settings.daily_goal_minutes} min today</Text>
          <TimerCard settings={view.state.data.settings} onSaved={onSaved} onSignedOut={signedOut} />
          <Button label={failed ? "Save failed, retry" : "Log 25 min manually"} onPress={() => log(view.state)} disabled={busy} />
          <Text style={s.heading}>Recent</Text>
          {view.state.data.sessions.slice(0, 5).map(x => (
            <View key={x.id} style={s.row}><Text style={s.fg}>{x.date} · {x.duration_minutes} min · {x.category}</Text></View>
          ))}
          <Pressable onPress={signIn} accessibilityRole="button" style={s.link}><Text style={s.muted}>Re-pair this device</Text></Pressable>
        </>)}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = (t: ReturnType<typeof useTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  content: { padding: 16, gap: 12 },
  title: { color: t.fg, fontSize: 28, fontWeight: "700" },
  big: { color: t.fg, fontSize: 40, fontWeight: "600", marginVertical: 8 },
  heading: { color: t.muted, fontSize: 13, textTransform: "uppercase", letterSpacing: 0.8, marginTop: 20 },
  row: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.line },
  fg: { color: t.fg, fontSize: 16 }, muted: { color: t.muted, fontSize: 16 }, error: { color: t.error, fontSize: 16 },
  link: { minHeight: 44, justifyContent: "center", marginTop: 12 }
});
