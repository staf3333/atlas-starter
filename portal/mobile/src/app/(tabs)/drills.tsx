import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Text } from "@/components/text";
import { formatCategoryLabel, getDeckCategories, loadBundledDeck, type DrillCard } from "atlas-drills/deck";
import { answerCurrentCard, createDrillSession, getSessionProgress, summarizeSession, type DrillSessionSize, type DrillSessionState } from "atlas-drills/engine";
import { summarizeStats } from "atlas-drills/stats";
import { Button, Chip, Eyebrow, Headline, Meter, Notice, Screen, ScreenHeader, Section } from "@/components/ui";
import { useTheme } from "@/theme";
import { haptic } from "@/lib/haptics";
import { useDrillsStore } from "@/stores";

const ALL = "all";
const SIZES: DrillSessionSize[] = [10, 20, "all"];

export default function Drills() {
  const t = useTheme();
  const { stats, offline, loading, waiting, record, refresh } = useDrillsStore();
  const deck = useMemo<readonly DrillCard[]>(() => loadBundledDeck(), []);
  const byId = useMemo(() => new Map(deck.map(card => [card.id, card])), [deck]);
  const categories = useMemo(() => getDeckCategories(deck), [deck]);
  const [category, setCategory] = useState(ALL);
  const [size, setSize] = useState<DrillSessionSize>(10);
  const [session, setSession] = useState<DrillSessionState | null>(null);
  const [revealed, setRevealed] = useState(false);

  const s = styles(t);
  const shell = (body: React.ReactNode) => <Screen>{body}</Screen>;

  if (!stats) {
    return shell(<>
      <ScreenHeader title="Drills" />
      {loading ? <ActivityIndicator color={t.accent} /> : <><Notice tone="bad">Could not reach the Atlas server.</Notice><Button label="Retry" onPress={refresh} /></>}
    </>);
  }

  const answer = (outcome: "got_it" | "missed") => {
    if (!session || session.queue.length === 0) return;
    if (outcome === "got_it") haptic.success(); else haptic.warning();
    void record(session.queue[0], outcome);
    setSession(answerCurrentCard(session, outcome));
    setRevealed(false);
  };

  const sync = (offline || waiting > 0) && (
    <Text mono style={{ color: t.inkMuted, fontSize: 12 }}>{offline ? "Offline. " : ""}{waiting > 0 ? `${waiting} answer${waiting === 1 ? "" : "s"} waiting to sync` : "Showing saved data"}</Text>
  );

  // Finished session.
  if (session?.completed) {
    const summary = summarizeSession(session);
    return shell(<>
      <ScreenHeader title="Session complete" />
      {sync}
      <Headline size={56}>{summary.firstTryAccuracyPct}%</Headline>
      <Text style={{ color: t.inkMuted, fontSize: 16 }}>first-try accuracy · {summary.firstTryGotItCount} of {summary.totalUnique} cards · {summary.totalAnswers} answers</Text>
      {summary.missedCards.length > 0 && (
        <Section title="Needs another look">
          {summary.missedCards.map(missed => (
            <View key={missed.cardId} style={s.row}>
              <Text style={{ color: t.ink, fontSize: 16 }}>{byId.get(missed.cardId)?.front ?? missed.cardId}</Text>
              <Text style={{ color: t.inkMuted, fontSize: 13 }}>missed {missed.misses}×</Text>
            </View>
          ))}
        </Section>
      )}
      <Button label="Drill again" onPress={() => { setSession(createDrillSession(deck, stats, { category, size })); setRevealed(false); }} />
      <Pressable onPress={() => setSession(null)} accessibilityRole="button" style={s.link}><Text style={{ color: t.inkMuted, fontSize: 16 }}>Back to setup</Text></Pressable>
    </>);
  }

  // Mid-session.
  if (session) {
    const card = byId.get(session.queue[0]);
    const progress = getSessionProgress(session);
    return shell(<>
      <View style={s.head}>
        <Eyebrow>{progress.clearedCount} / {progress.totalUnique} cleared{progress.isRetryCard ? " · retry" : ""}</Eyebrow>
        <Pressable onPress={() => setSession(null)} accessibilityRole="button" style={s.link}><Text style={{ color: t.inkMuted }}>End</Text></Pressable>
      </View>
      <Meter fraction={progress.pct / 100} color={t.signal} height={8} />
      {sync}
      <Pressable onPress={() => setRevealed(true)} disabled={revealed} accessibilityRole="button" accessibilityLabel={revealed ? "Answer shown" : "Reveal answer"}
        style={[s.card, { borderColor: t.border, backgroundColor: t.surface }]}>
        <Eyebrow>{card ? formatCategoryLabel(card.category) : ""}</Eyebrow>
        <Text style={{ color: t.ink, fontSize: 22, fontWeight: "600" }}>{card?.front}</Text>
        {revealed
          ? <Text style={{ color: t.ink, fontSize: 18, lineHeight: 26 }}>{card?.back}</Text>
          : <Text style={{ color: t.inkMuted, fontSize: 16 }}>Tap to reveal</Text>}
      </Pressable>
      {revealed ? (
        <View style={s.answers}>
          <Pressable accessibilityRole="button" onPress={() => answer("missed")} style={[s.answer, { borderColor: t.negativeBorder, backgroundColor: t.negativeSoft }]}><Text style={{ color: t.negative, fontSize: 17, fontWeight: "600" }}>Missed</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => answer("got_it")} style={[s.answer, { backgroundColor: t.accentSolid, borderColor: t.accentSolid }]}><Text style={{ color: "#fff", fontSize: 17, fontWeight: "600" }}>Got it</Text></Pressable>
        </View>
      ) : <Button label="Reveal" onPress={() => setRevealed(true)} />}
    </>);
  }

  // Setup.
  const summary = summarizeStats(deck, stats);
  const count = category === ALL ? deck.length : categories.find(c => c.name === category)?.count ?? 0;
  return shell(<>
    <ScreenHeader title="Drills" />
    {sync}
    <Headline size={56}>{summary.accuracyPct === null ? "—" : `${summary.accuracyPct}%`}</Headline>
    <Text style={{ color: t.inkMuted, fontSize: 16 }}>{summary.seenCards} of {summary.totalCards} seen · {summary.masteredCards} mastered</Text>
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
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  link: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
  card: { minHeight: 240, borderWidth: 1, borderRadius: 6, padding: 20, gap: 14, justifyContent: "center" },
  answers: { flexDirection: "row", gap: 12 },
  answer: { flex: 1, minHeight: 56, borderWidth: 1, borderRadius: 4, alignItems: "center", justifyContent: "center" },
  row: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border, gap: 2 }
});
