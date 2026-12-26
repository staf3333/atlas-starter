import { dateLabel } from "atlas-finance/format";
import type { FinanceData } from "atlas-finance/data";
import { Sparkline } from "@/components/charts";
import { AmountRow } from "@/components/finance/amount-row";
import { Text } from "@/components/text";
import { Card, Eyebrow, Headline, Section } from "@/components/ui";
import { netWorthTrend } from "@/lib/finance-view";
import { usePrivacy } from "@/lib/privacy";
import { useTheme } from "@/theme";

/** Net worth with its 90-day trend, then every asset and liability. */
export function AccountsView({ data }: { data: FinanceData }) {
  const t = useTheme();
  const { hidden, money } = usePrivacy();
  const trend = netWorthTrend(data, 90);
  const snap = data.snapshot;
  return <>
    <Card>
      <Eyebrow>Net worth</Eyebrow>
      <Headline>{money(snap.net_worth_cents)}</Headline>
      {trend && <>
        <Sparkline values={hidden ? [] : trend.values} color={trend.change >= 0 ? t.positive : t.negative} label="Net worth over the last 90 days" />
        <Text mono style={{ color: trend.change >= 0 ? t.positive : t.negative, fontSize: 12 }}>{trend.change >= 0 ? "+" : "-"}{money(Math.abs(trend.change))} since {dateLabel(trend.since)}</Text>
      </>}
      <Text mono style={{ color: t.inkMuted, fontSize: 11 }}>As of {dateLabel(snap.date)}</Text>
    </Card>
    <Section title="Assets" hint={money(snap.assets_cents)}>
      {snap.assets.map(row => <AmountRow key={`${row.provider}/${row.account}`} title={row.account} sub={row.provider} value={money(row.value_cents)} />)}
    </Section>
    <Section title="Liabilities" hint={money(snap.liabilities_cents)}>
      {snap.liabilities.length === 0 && <Text style={{ color: t.inkMuted }}>None.</Text>}
      {snap.liabilities.map(row => <AmountRow key={`${row.provider}/${row.account}`} title={row.account} sub={row.provider} value={money(row.value_cents)} />)}
    </Section>
  </>;
}
