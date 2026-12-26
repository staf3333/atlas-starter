import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AuthError } from "@/lib/api";
import { pairDevice } from "@/lib/auth";
import { loadFocus, logSession, todayMinutes, type FocusState } from "@/lib/focus";
import { useTheme } from "@/lib/theme";
import { TimerCard } from "@/components/timer-card";

type View_ = { kind: "loading" } | { kind: "signed-out"; note?: string } | { kind: "offline" } | { kind: "focus"; state: FocusState };

export default function Home() {
  const theme = useTheme();
  const [view, setView] = useState<View_>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async () => {
    try { setView({ kind: "focus", state: await loadFocus() }); }
    catch (error) { setView(error instanceof AuthError ? { kind: "signed-out" } : { kind: "offline" }); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const onSaved = useCallback((state: FocusState) => setView({ kind: "focus", state }), []);

  const signIn = async () => {
    setBusy(true);
    const ok = await pairDevice().catch(() => false);
    setBusy(false);
    if (ok) await refresh(); else setView({ kind: "signed-out", note: "Sign-in did not complete. Try again." });
  };

  const log = async (state: FocusState) => {
    setBusy(true); setFailed(false);
    try { setView({ kind: "focus", state: await logSession(25, state.data.settings.categories[0] ?? "Study") }); }
    catch (error) { if (error instanceof AuthError) setView({ kind: "signed-out" }); else setFailed(true); }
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
          <Button theme={theme} label="Retry" onPress={refresh} />
        </>)}
        {view.kind === "signed-out" && (<>
          <Text style={s.title}>Atlas</Text>
          <Text style={s.muted}>{view.note ?? "Sign in to your Atlas server to continue."}</Text>
          <Button theme={theme} label="Sign in" onPress={signIn} disabled={busy} />
        </>)}
        {view.kind === "focus" && (<>
          <Text style={s.title}>Focus</Text>
          <Text style={s.big}>{todayMinutes(view.state.data.sessions)} / {view.state.data.settings.daily_goal_minutes} min today</Text>
          <TimerCard settings={view.state.data.settings} onSaved={onSaved} onSignedOut={() => setView({ kind: "signed-out" })} />
          <Button theme={theme} label={failed ? "Save failed, retry" : "Log 25 min manually"} onPress={() => log(view.state)} disabled={busy} />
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

function Button({ theme, label, onPress, disabled }: { theme: ReturnType<typeof useTheme>; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled}
      style={{ minHeight: 44, borderRadius: 12, backgroundColor: theme.accent, alignItems: "center", justifyContent: "center", paddingHorizontal: 20, opacity: disabled ? 0.5 : 1 }}>
      <Text style={{ color: "#fff", fontSize: 16, fontWeight: "600" }}>{label}</Text>
    </Pressable>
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
