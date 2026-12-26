import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { formatCategoryLabel, getDeckCategories, loadBundledDeck, type DrillCard } from "atlas-drills/deck";
import { answerCurrentCard, createDrillSession, getSessionProgress, summarizeSession, type DrillSessionSize, type DrillSessionState } from "atlas-drills/engine";
import { summarizeStats } from "atlas-drills/stats";
import { Button, Chip, Section } from "@/components/ui";
import { useSession } from "@/lib/session";
import { useTheme } from "@/lib/theme";
import { useDrills } from "@/lib/use-drills";

const ALL = "all";
const SIZES: DrillSessionSize[] = [10, 20, "all"];

export default function Drills() {
  const t = useTheme();
  const { signedOut } = useSession();
  const { stats, offline, loading, waiting, record, refresh } = useDrills(signedOut);
  const deck = useMemo<readonly DrillCard[]>(() => loadBundledDeck(), []);
  const byId = useMemo(() => new Map(deck.map(card => [card.id, card])), [deck]);
  const categories = useMemo(() => getDeckCategories(deck), [deck]);
  const [category, setCategory] = useState(ALL);
  const [size, setSize] = useState<DrillSessionSize>(10);
  const [session, setSession] = useState<DrillSessionState | null>(null);
  const [revealed, setRevealed] = useState(false);

  const s = styles(t);
  const shell = (body: React.ReactNode) => (
    <SafeAreaView style={s.screen}><ScrollView contentContainerStyle={s.content}>{body}</ScrollView></SafeAreaView>
  );

  if (!stats) {
    return shell(<>
      <Text style={s.title}>Drills</Text>
      {loading ? <ActivityIndicator color={t.accent} /> : <><Text style={{ color: t.error, fontSize: 16 }}>Could not reach the Atlas server.</Text><Button label="Retry" onPress={refresh} /></>}
    </>);
  }

  const answer = (outcome: "got_it" | "missed") => {
    if (!session || session.queue.length === 0) return;
    void record(session.queue[0], outcome);
    setSession(answerCurrentCard(session, outcome));
    setRevealed(false);
  };

  const sync = (offline || waiting > 0) && (
    <Text style={{ color: t.muted, fontSize: 13 }}>{offline ? "Offline. " : ""}{waiting > 0 ? `${waiting} answer${waiting === 1 ? "" : "s"} waiting to sync` : "Showing saved data"}</Text>
  );

  // Finished session.
  if (session?.completed) {
    const summary = summarizeSession(session);
    return shell(<>
      <Text style={s.title}>Session complete</Text>
      {sync}
      <Text style={s.big}>{summary.firstTryAccuracyPct}%</Text>
      <Text style={{ color: t.muted, fontSize: 16 }}>first-try accuracy · {summary.firstTryGotItCount} of {summary.totalUnique} cards · {summary.totalAnswers} answers</Text>
      {summary.missedCards.length > 0 && (
        <Section title="Needs another look">
          {summary.missedCards.map(missed => (
            <View key={missed.cardId} style={s.row}>
              <Text style={{ color: t.fg, fontSize: 16 }}>{byId.get(missed.cardId)?.front ?? missed.cardId}</Text>
              <Text style={{ color: t.muted, fontSize: 13 }}>missed {missed.misses}×</Text>
            </View>
          ))}
        </Section>
      )}
      <Button label="Drill again" onPress={() => { setSession(createDrillSession(deck, stats, { category, size })); setRevealed(false); }} />
      <Pressable onPress={() => setSession(null)} accessibilityRole="button" style={s.link}><Text style={{ color: t.muted, fontSize: 16 }}>Back to setup</Text></Pressable>
    </>);
  }

  // Mid-session.
  if (session) {
    const card = byId.get(session.queue[0]);
    const progress = getSessionProgress(session);
    return shell(<>
      <View style={s.head}>
        <Text style={{ color: t.muted, fontSize: 13 }}>{progress.clearedCount} / {progress.totalUnique} cleared{progress.isRetryCard ? " · retry" : ""}</Text>
        <Pressable onPress={() => setSession(null)} accessibilityRole="button" style={s.link}><Text style={{ color: t.muted }}>End</Text></Pressable>
      </View>
      <View style={[s.bar, { backgroundColor: t.line }]}><View style={{ width: `${progress.pct}%`, height: 4, borderRadius: 2, backgroundColor: t.accent }} /></View>
      {sync}
      <Pressable onPress={() => setRevealed(true)} disabled={revealed} accessibilityRole="button" accessibilityLabel={revealed ? "Answer shown" : "Reveal answer"}
        style={[s.card, { borderColor: t.line, backgroundColor: t.card }]}>
        <Text style={{ color: t.muted, fontSize: 13, textTransform: "uppercase", letterSpacing: 0.8 }}>{card ? formatCategoryLabel(card.category) : ""}</Text>
        <Text style={{ color: t.fg, fontSize: 22, fontWeight: "600" }}>{card?.front}</Text>
        {revealed
          ? <Text style={{ color: t.fg, fontSize: 18, lineHeight: 26 }}>{card?.back}</Text>
          : <Text style={{ color: t.muted, fontSize: 16 }}>Tap to reveal</Text>}
      </Pressable>
      {revealed ? (
        <View style={s.answers}>
          <Pressable accessibilityRole="button" onPress={() => answer("missed")} style={[s.answer, { borderColor: t.error }]}><Text style={{ color: t.error, fontSize: 17, fontWeight: "600" }}>Missed</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => answer("got_it")} style={[s.answer, { backgroundColor: t.accent, borderColor: t.accent }]}><Text style={{ color: "#fff", fontSize: 17, fontWeight: "600" }}>Got it</Text></Pressable>
        </View>
      ) : <Button label="Reveal" onPress={() => setRevealed(true)} />}
    </>);
  }

  // Setup.
  const summary = summarizeStats(deck, stats);
  const count = category === ALL ? deck.length : categories.find(c => c.name === category)?.count ?? 0;
  return shell(<>
    <Text style={s.title}>Drills</Text>
    {sync}
    <Text style={s.big}>{summary.accuracyPct === null ? "—" : `${summary.accuracyPct}%`}</Text>
    <Text style={{ color: t.muted, fontSize: 16 }}>{summary.seenCards} of {summary.totalCards} seen · {summary.masteredCards} mastered</Text>
    <Section title="Category">
      <View style={s.chips}>
        <Chip label={`All · ${deck.length}`} selected={category === ALL} onPress={() => setCategory(ALL)} />
        {categories.map(c => <Chip key={c.name} label={`${formatCategoryLabel(c.name)} · ${c.count}`} selected={category === c.name} onPress={() => setCategory(c.name)} />)}
      </View>
    </Section>
    <Section title="Cards" hint="weakest first">
      <View style={s.chips}>{SIZES.map(option => <Chip key={String(option)} label={option === "all" ? "All" : String(option)} selected={size === option} onPress={() => setSize(option)} />)}</View>
    </Section>
    <Button label="Start" disabled={count === 0} onPress={() => { setSession(createDrillSession(deck, stats, { category, size })); setRevealed(false); }} />
  </>);
}

const styles = (t: ReturnType<typeof useTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  content: { padding: 16, gap: 16, paddingBottom: 40 },
  title: { color: t.fg, fontSize: 28, fontWeight: "700" },
  big: { color: t.fg, fontSize: 56, fontWeight: "600" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  link: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
  bar: { height: 4, borderRadius: 2 },
  card: { minHeight: 240, borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, padding: 20, gap: 14, justifyContent: "center" },
  answers: { flexDirection: "row", gap: 12 },
  answer: { flex: 1, minHeight: 56, borderWidth: 1.5, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  row: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.line, gap: 2 }
});
