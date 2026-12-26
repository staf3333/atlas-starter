import { useMemo } from "react";
import { StyleSheet, Text, View, useColorScheme } from "react-native";
import type { FinanceData } from "atlas-finance/data";
import { dateLabel } from "atlas-finance/format";
import { LineChart } from "@/components/charts";
import { Section } from "@/components/ui";
import { CHART_PALETTE } from "@/lib/finance-flows";
import { planModel } from "@/lib/finance-plan";
import { usePrivacy } from "@/lib/privacy";
import { useTheme } from "@/lib/theme";

export function PlanView({ data }: { data: FinanceData }) {
  const t = useTheme();
  const { money, hidden } = usePrivacy();
  const scheme = useColorScheme() === "light" ? "light" : "dark";
  const plan = useMemo(() => planModel(data), [data]);
  const { readiness, runway, travel, milestone } = plan;
  const lineColors = [CHART_PALETTE[scheme][0], CHART_PALETTE[scheme][3], CHART_PALETTE[scheme][2]];
  const card = [s.card, { borderColor: t.line, backgroundColor: t.card }];
  const eyebrow = { color: t.muted, fontSize: 13, textTransform: "uppercase" as const, letterSpacing: 0.8 };
  const big = { color: t.fg, fontSize: 32, fontWeight: "600" as const };
  const meta = { color: t.muted, fontSize: 13 };
  const line = (label: string, value: string, sub?: string) => (
    <View style={s.line} key={label}>
      <View style={{ flex: 1 }}><Text style={{ color: t.fg, fontSize: 15 }}>{label}</Text>{sub ? <Text style={meta}>{sub}</Text> : null}</View>
      <Text style={{ color: t.fg, fontSize: 15, fontWeight: "600" }}>{value}</Text>
    </View>
  );

  return <>
    <View style={card}>
      <Text style={eyebrow}>What can I spend?</Text>
      {readiness.headroomCents !== null ? <>
        <Text style={big}>{money(Math.abs(readiness.headroomCents), true)}{readiness.headroomCents < 0 ? " shortfall" : ""}</Text>
        <Text style={meta}>Dated estimate · inputs {readiness.planningDate ? dateLabel(readiness.planningDate) : "not dated"}</Text>
      </> : runway ? <>
        <Text style={big}>{money(runway.cash.cents, true)}</Text>
        <Text style={meta}>Synced bank cash ({runway.cash.accounts.join(", ")}){runway.cash.excludedManualAccounts.length > 0 ? ` · excludes ${money(runway.cash.excludedManualCents)} stale/manual` : ""}</Text>
        {line("Est. 30-day cash position", money(runway.projected30Cents, true), `−${money(runway.outflows30Cents, true)} bills & cards${runway.inflows30Cents > 0 ? ` · +${money(runway.inflows30Cents, true)} (${runway.checks30Summary})` : ""}`)}
        {line("Est. 60-day cash position", money(runway.projected60Cents, true), `−${money(runway.outflows60Cents, true)} bills & recurring${runway.inflows60Cents > 0 ? ` · +${money(runway.inflows60Cents, true)} (${runway.checks60Summary})` : ""}`)}
        <Text style={meta}>Live estimate · {readiness.missing.length} plan {readiness.missing.length === 1 ? "input" : "inputs"} unconfirmed</Text>
      </> : <>
        <Text style={big}>Not established</Text>
        <Text style={{ color: t.warning, fontSize: 14 }}>{readiness.missing.length} plan {readiness.missing.length === 1 ? "input" : "inputs"} needed</Text>
      </>}
      <Text style={meta}>Estimates are not verified spendable cash. {plan.cashPlanSaved ? "Update the cash plan in the web app." : "Set up the cash plan in the web app."}</Text>
    </View>

    <Section title="Upcoming">
      {plan.upcoming.length === 0 && <Text style={{ color: t.muted }}>No dated references saved.</Text>}
      {plan.upcoming.map(row => (
        <View key={row.key} style={[s.line, { borderBottomColor: t.line, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8 }]}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.fg, fontSize: 16 }}>{row.label}</Text>
            <Text style={meta}>{dateLabel(row.date)} · {row.status}</Text>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            {row.kind === "rsu" ? <>
              <Text style={{ color: t.fg, fontSize: 15 }}>{hidden ? "••• shares" : `${row.shares} gross`}</Text>
              {!hidden && row.netSharesText && <Text style={meta}>~{row.netSharesText} net{row.netValueCents !== null ? ` · ${money(row.netValueCents, true)}` : ""}</Text>}
            </> : row.kind === "espp" ? <>
              <Text style={{ color: t.fg, fontSize: 15 }}>~{money(row.amountCents, true)} est. FMV</Text>
              <Text style={meta}>~{money(row.contributedCents, true)} contributed{row.estimatedSharesText && !hidden ? ` · ~${row.estimatedSharesText} shares` : ""}</Text>
            </> : <Text style={{ color: t.fg, fontSize: 15 }}>{money(row.amountCents)}</Text>}
          </View>
        </View>
      ))}
      <Text style={meta}>{plan.upcomingNote}</Text>
    </Section>

    <View style={card}>
      <Text style={eyebrow}>Travel</Text>
      <Text style={big}>{travel.annualCents !== null ? money(travel.annualCents, true) : "Not chosen"}</Text>
      <Text style={meta}>{travel.start && travel.end ? `${dateLabel(travel.start)} to ${dateLabel(travel.end)}` : "No dated allowance recorded."}</Text>
      {travel.pct !== null && <View style={[s.track, { backgroundColor: t.line }]}><View style={{ width: `${travel.pct}%`, height: 8, borderRadius: 4, backgroundColor: travel.warn ? t.error : t.warning }} /></View>}
      {travel.captured && line("Captured spend", money(travel.spentCents), "Live posted spend")}
      {line(travel.captured ? "Remaining allowance (est.)" : "Remaining allowance", money(travel.remainingCents))}
      {line("Cash after bookings", money(travel.uncommittedCashCents))}
      <Text style={{ color: travel.warn ? t.error : t.muted, fontSize: 13 }}>{travel.note}</Text>
    </View>

    <View style={card}>
      <Text style={eyebrow}>Wealth milestone</Text>
      <Text style={big}>{money(milestone.goalCents, true)}</Text>
      <Text style={meta}>{milestone.status} · {milestone.horizonYears === null ? "Horizon not established" : `${milestone.horizonYears}-year horizon`} · milestone, not a forecast</Text>
      {milestone.lines.length > 0 && !hidden && <>
        <LineChart lines={milestone.lines.map((l, i) => ({ ...l, color: lineColors[i % lineColors.length] }))} goal={milestone.goalCents} label="Wealth milestone illustrative trajectory" />
        <View style={s.legend}>{milestone.lines.map((l, i) => <Text key={l.name} style={{ color: lineColors[i % lineColors.length], fontSize: 13 }}>● {l.name} return</Text>)}</View>
        {milestone.lines.map(l => <Text key={l.name} style={meta}>{l.name}: {money(l.values.at(-1) ?? null, true)} in year {l.values.length - 1}</Text>)}
      </>}
      {hidden && <Text style={meta}>Chart hidden while amounts are hidden.</Text>}
    </View>
  </>;
}

const s = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 16, gap: 8 },
  line: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 40 },
  track: { height: 8, borderRadius: 4 },
  legend: { flexDirection: "row", gap: 14, flexWrap: "wrap" }
});
