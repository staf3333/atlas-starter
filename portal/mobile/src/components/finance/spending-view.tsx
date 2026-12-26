import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { dateLabel, monthLabel } from "atlas-finance/format";
import type { FinanceData } from "atlas-finance/data";
import { BarRow } from "@/components/charts";
import { AmountRow } from "@/components/finance/amount-row";
import { Text } from "@/components/text";
import { Card, Eyebrow, Headline, Meter, Section } from "@/components/ui";
import { categoryRows, initialMonth, monthsOf, paceFor, recentSpending, shiftMonth } from "@/lib/finance-view";
import { usePrivacy } from "@/lib/privacy";
import { MASK } from "@/lib/finance-view";
import { useSchemeColor, useTheme } from "@/theme";

/** One month of spending: the pace against its target, by category, and the latest purchases. Step between months with the arrows. */
export function SpendingView({ data }: { data: FinanceData }) {
  const t = useTheme();
  const scheme = useSchemeColor();
  const { hidden, money } = usePrivacy();
  const [month, setMonth] = useState<string | null>(null);
  const months = useMemo(() => monthsOf(data), [data]);
  const current = month ?? initialMonth(data);
  const pace = paceFor(data, current);
  const tone = pace ? (pace.tone === "on_track" ? t.positive : pace.tone === "ahead" ? t.signal : t.negative) : t.inkMuted;
  const categories = categoryRows(data, current);
  const recent = recentSpending(data, current);
  return <>
    <View style={s.monthRow}>
      <Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => setMonth(shiftMonth(months, current, -1))} style={s.step}><Text style={{ color: t.accent, fontSize: 24 }}>‹</Text></Pressable>
      <Text accessibilityRole="header" style={{ color: t.ink, fontSize: 17, fontWeight: "600" }}>{current ? monthLabel(current) : "No data"}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => setMonth(shiftMonth(months, current, 1))} style={s.step}><Text style={{ color: t.accent, fontSize: 24 }}>›</Text></Pressable>
    </View>

    {pace ? (
      <Card>
        <Eyebrow>{pace.isPartial ? "Month to date" : "Month total"}</Eyebrow>
        <Headline>{money(pace.postedCents)}</Headline>
        <Text mono style={{ color: t.inkMuted, fontSize: 12 }}>of {money(pace.targetCents)} · {pace.targetLabel.toLowerCase()}</Text>
        <Meter fraction={pace.fillPct / 100} color={tone} />
        <Text style={{ color: tone, fontSize: 14, fontWeight: "600" }}>
          {pace.tone === "on_track" ? "On track" : pace.tone === "ahead" ? "Ahead of pace" : "Over budget"}
          {pace.isPartial ? ` · ${money(pace.safeDailyBurnCents)}/day for ${pace.daysRemaining} days` : ""}
        </Text>
      </Card>
    ) : <Text style={{ color: t.inkMuted, fontSize: 15 }}>No spending target yet for this month.</Text>}

    <Section title="By category">
      {categories.length === 0 && <Text style={{ color: t.inkMuted }}>No posted spending this month.</Text>}
      {categories.map(row => <BarRow key={row.name} label={row.name} value={money(row.cents)} fraction={row.fraction} color={scheme(row.color)} />)}
    </Section>

    <Section title="Recent">
      {recent.length === 0 && <Text style={{ color: t.inkMuted }}>Nothing yet.</Text>}
      {recent.map(row => <AmountRow key={row.id} title={hidden ? MASK : row.description} sub={`${dateLabel(row.date)} · ${row.category}${row.status === "uncleared" ? " · pending" : ""}`} value={money(-row.amount_cents)} />)}
    </Section>
  </>;
}

const s = StyleSheet.create({
  monthRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  step: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" }
});
