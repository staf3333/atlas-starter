import { useMemo } from "react";
import { View } from "react-native";
import { localDateKey } from "atlas-life/analytics";
import { loadBundledDeck } from "atlas-drills/deck";
import { Text } from "@/components/text";
import { Meter } from "@/components/ui";
import { cardStatus, drillsCard, financeCard, focusCard, learnCard, lifeCard } from "@/lib/home";
import { usePrivacy } from "@/lib/privacy";
import { WORKSPACES, type Workspace } from "@/lib/workspaces";
import { useDrillsStore, useFinanceStore, useFocusStore, useLearnStore, useLifeStore } from "@/stores";
import { useTheme } from "@/theme";
import { HomeCard, StatRow } from "./home-card";

const workspace = (key: Workspace["key"]) => WORKSPACES.find(item => item.key === key)!;
const deck = loadBundledDeck();

export function FocusHomeCard() {
  const t = useTheme();
  const { state, loading } = useFocusStore();
  const card = useMemo(() => (state ? focusCard(state, localDateKey()) : null), [state]);
  return (
    <HomeCard workspace={workspace("focus")} status={cardStatus(card !== null, loading)} badge={card?.badge}>
      {card && <>
        {card.stats.map(stat => <StatRow key={stat.label} {...stat} />)}
        <Meter fraction={card.sprintPct / 100} color={t.signal} height={10} />
      </>}
    </HomeCard>
  );
}

export function LifeHomeCard() {
  const { view, focus, loading } = useLifeStore();
  const card = useMemo(() => (view ? lifeCard(view, focus ?? null, localDateKey()) : null), [view, focus]);
  return (
    <HomeCard workspace={workspace("life")} status={cardStatus(card !== null, loading)} badge={card ? { label: card.badge, tone: "neutral" } : undefined}>
      {card?.stats.map(stat => <StatRow key={stat.label} {...stat} />)}
    </HomeCard>
  );
}

export function DrillsHomeCard() {
  const { stats, loading } = useDrillsStore();
  const card = useMemo(() => (stats ? drillsCard(stats, deck) : null), [stats]);
  return (
    <HomeCard workspace={workspace("drills")} status={cardStatus(card !== null, loading)} badge={card ? { label: card.badge, tone: "neutral" } : undefined}>
      {card?.stats.map(stat => <StatRow key={stat.label} {...stat} />)}
    </HomeCard>
  );
}

export function LearnHomeCard() {
  const { items, loading } = useLearnStore();
  const card = useMemo(() => (items ? learnCard(items) : null), [items]);
  return (
    <HomeCard workspace={workspace("learn")} status={cardStatus(card !== null, loading)} badge={card ? { label: card.badge, tone: "neutral" } : undefined}>
      {card?.stats.map(stat => <StatRow key={stat.label} {...stat} />)}
    </HomeCard>
  );
}

const TONE = { on_track: { label: "On track", tone: "good" }, ahead: { label: "Ahead of pace", tone: "warning" }, over: { label: "Over budget", tone: "bad" } } as const;

export function FinanceHomeCard() {
  const t = useTheme();
  const { money, hidden } = usePrivacy();
  const { state, loading } = useFinanceStore();
  const data = state?.data ?? null;
  const card = useMemo(() => (data ? financeCard(data) : null), [data]);
  const tone = card?.tone ? TONE[card.tone] : undefined;
  return (
    <HomeCard workspace={workspace("finance")} status={cardStatus(card !== null, loading)} badge={tone}>
      {card && <>
        {card.postedCents !== null && card.targetCents !== null && <>
          <StatRow label="Spent this month" value={`${money(card.postedCents)} of ${money(card.targetCents)}`} />
          {/* The bar shows a proportion of money, so it hides with the amounts. */}
          {!hidden && <Meter fraction={card.postedCents / Math.max(1, card.targetCents)} color={card.tone === "over" ? t.negative : card.tone === "ahead" ? t.signal : t.positive} height={10} />}
        </>}
        <StatRow label="Net worth" value={money(card.netWorthCents)} />
        {card.reviewCount > 0 && <StatRow label="Needs review" value={`${card.reviewCount} transaction${card.reviewCount === 1 ? "" : "s"}`} />}
      </>}
    </HomeCard>
  );
}

/** The cards, in the order the workspaces are listed. */
export function WorkspaceCards() {
  return (
    <View style={{ gap: 12 }}>
      <FocusHomeCard /><LifeHomeCard /><DrillsHomeCard /><LearnHomeCard /><FinanceHomeCard />
    </View>
  );
}
