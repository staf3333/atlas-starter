import { useMemo } from "react";
import { StyleSheet, View, useColorScheme } from "react-native";
import { Text } from "@/components/text";
import type { FinanceData } from "atlas-finance/data";
import { dateLabel } from "atlas-finance/format";
import { LineChart } from "@/components/charts";
import { Card, Eyebrow, Headline, Meter, Num, Section } from "@/components/ui";
import { planModel } from "@/lib/finance-plan";
import { usePrivacy } from "@/lib/privacy";
import { useTheme } from "@/theme";

export function PlanView({ data }: { data: FinanceData }) {
  const t = useTheme();
  const { money, hidden } = usePrivacy();
  const plan = useMemo(() => planModel(data), [data]);
  const { readiness, runway, travel, milestone } = plan;
  const lineColors = [t.chart[0], t.chart[3], t.chart[2]];
  const meta = { color: t.inkMuted, fontSize: 13 };
  const line = (label: string, value: string, sub?: string) => (
    <View style={s.line} key={label}>
      <View style={{ flex: 1 }}><Text style={{ color: t.ink, fontSize: 15 }}>{label}</Text>{sub ? <Text style={meta}>{sub}</Text> : null}</View>
      <Num weight="600">{value}</Num>
    </View>
  );

  return <>
    <Card>
      <Eyebrow>What can I spend?</Eyebrow>
      {readiness.headroomCents !== null ? <>
        <Headline>{money(Math.abs(readiness.headroomCents), true)}{readiness.headroomCents < 0 ? " shortfall" : ""}</Headline>
        <Text style={meta}>Dated estimate · inputs {readiness.planningDate ? dateLabel(readiness.planningDate) : "not dated"}</Text>
      </> : runway ? <>
        <Headline>{money(runway.cash.cents, true)}</Headline>
        <Text style={meta}>Synced bank cash ({runway.cash.accounts.join(", ")}){runway.cash.excludedManualAccounts.length > 0 ? ` · excludes ${money(runway.cash.excludedManualCents)} stale/manual` : ""}</Text>
        {line("Est. 30-day cash position", money(runway.projected30Cents, true), `−${money(runway.outflows30Cents, true)} bills & cards${runway.inflows30Cents > 0 ? ` · +${money(runway.inflows30Cents, true)} (${runway.checks30Summary})` : ""}`)}
        {line("Est. 60-day cash position", money(runway.projected60Cents, true), `−${money(runway.outflows60Cents, true)} bills & recurring${runway.inflows60Cents > 0 ? ` · +${money(runway.inflows60Cents, true)} (${runway.checks60Summary})` : ""}`)}
        <Text style={meta}>Live estimate · {readiness.missing.length} plan {readiness.missing.length === 1 ? "input" : "inputs"} unconfirmed</Text>
      </> : <>
        <Headline>Not established</Headline>
        <Text style={{ color: t.warning, fontSize: 14 }}>{readiness.missing.length} plan {readiness.missing.length === 1 ? "input" : "inputs"} needed</Text>
      </>}
      <Text style={meta}>Estimates are not verified spendable cash. {plan.cashPlanSaved ? "Update the cash plan in the web app." : "Set up the cash plan in the web app."}</Text>
    </Card>

    <Section title="Upcoming">
      {plan.upcoming.length === 0 && <Text style={{ color: t.inkMuted }}>No dated references saved.</Text>}
      {plan.upcoming.map(row => (
        <View key={row.key} style={[s.line, { borderBottomColor: t.border, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 8 }]}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.ink, fontSize: 16 }}>{row.label}</Text>
            <Text style={meta}>{dateLabel(row.date)} · {row.status}</Text>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            {row.kind === "rsu" ? <>
              <Text style={{ color: t.ink, fontSize: 15 }}>{hidden ? "••• shares" : `${row.shares} gross`}</Text>
              {!hidden && row.netSharesText && <Text style={meta}>~{row.netSharesText} net{row.netValueCents !== null ? ` · ${money(row.netValueCents, true)}` : ""}</Text>}
            </> : row.kind === "espp" ? <>
              <Text style={{ color: t.ink, fontSize: 15 }}>~{money(row.amountCents, true)} est. FMV</Text>
              <Text style={meta}>~{money(row.contributedCents, true)} contributed{row.estimatedSharesText && !hidden ? ` · ~${row.estimatedSharesText} shares` : ""}</Text>
            </> : <Text style={{ color: t.ink, fontSize: 15 }}>{money(row.amountCents)}</Text>}
          </View>
        </View>
      ))}
      <Text style={meta}>{plan.upcomingNote}</Text>
    </Section>

    <Card>
      <Eyebrow>Travel</Eyebrow>
      <Headline>{travel.annualCents !== null ? money(travel.annualCents, true) : "Not chosen"}</Headline>
      <Text style={meta}>{travel.start && travel.end ? `${dateLabel(travel.start)} to ${dateLabel(travel.end)}` : "No dated allowance recorded."}</Text>
      {travel.pct !== null && <Meter fraction={travel.pct / 100} color={travel.warn ? t.negative : t.signal} />}
      {travel.captured && line("Captured spend", money(travel.spentCents), "Live posted spend")}
      {line(travel.captured ? "Remaining allowance (est.)" : "Remaining allowance", money(travel.remainingCents))}
      {line("Cash after bookings", money(travel.uncommittedCashCents))}
      <Text style={{ color: travel.warn ? t.negative : t.inkMuted, fontSize: 13 }}>{travel.note}</Text>
    </Card>

    <Card>
      <Eyebrow>Wealth milestone</Eyebrow>
      <Headline>{money(milestone.goalCents, true)}</Headline>
      <Text style={meta}>{milestone.status} · {milestone.horizonYears === null ? "Horizon not established" : `${milestone.horizonYears}-year horizon`} · milestone, not a forecast</Text>
      {milestone.lines.length > 0 && !hidden && <>
        <LineChart lines={milestone.lines.map((l, i) => ({ ...l, color: lineColors[i % lineColors.length] }))} goal={milestone.goalCents} label="Wealth milestone illustrative trajectory" />
        <View style={s.legend}>{milestone.lines.map((l, i) => <Text key={l.name} style={{ color: lineColors[i % lineColors.length], fontSize: 13 }}>● {l.name} return</Text>)}</View>
        {milestone.lines.map(l => <Text key={l.name} style={meta}>{l.name}: {money(l.values.at(-1) ?? null, true)} in year {l.values.length - 1}</Text>)}
      </>}
      {hidden && <Text style={meta}>Chart hidden while amounts are hidden.</Text>}
    </Card>
  </>;
}

const s = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 40 },
  legend: { flexDirection: "row", gap: 14, flexWrap: "wrap" }
});
