import { Redirect, router, useLocalSearchParams, type Href } from "expo-router";
import { Pressable, View } from "react-native";
import { Sparkline } from "@/components/charts";
import { FinanceScreen } from "@/components/finance/finance-screen";
import { Text } from "@/components/text";
import { Card, Eyebrow, Headline, Meter, Pill, Section } from "@/components/ui";
import { financeRedirect, FINANCE_VIEWS } from "@/lib/finance-nav";
import { financeCard } from "@/lib/home";
import { monthLabel, dateLabel } from "atlas-finance/format";
import { netWorthTrend, paceFor } from "@/lib/finance-view";
import { usePrivacy } from "@/lib/privacy";
import { radius, space, useTheme } from "@/theme";

/** Finance at a glance: this month's pace and net worth, then the way into each detail screen. */
export default function Finance() {
  const t = useTheme();
  const params = useLocalSearchParams<{ tab?: string; open?: string }>();
  const { hidden, money } = usePrivacy();
  // Links written for the old single-screen Finance (`/finance?tab=plan`) keep working.
  const target = financeRedirect(params);
  if (target) return <Redirect href={target as Href} />;

  const open = (href: string) => router.push(href as Href);
  return (
    <FinanceScreen title="Finance" back>
      {data => {
        const overview = financeCard(data);
        const pace = paceFor(data, overview.month);
        const trend = netWorthTrend(data, 90);
        const tone = pace ? (pace.tone === "on_track" ? t.positive : pace.tone === "ahead" ? t.signal : t.negative) : t.inkMuted;
        const link = (href: string, label: string) => ({ onPress: () => open(href), accessibilityRole: "button" as const, accessibilityLabel: label });
        return <>
          <Pressable {...link("/finance/spending", "Spending details")}>
            <Card>
              <Eyebrow>Spending · {monthLabel(overview.month)}</Eyebrow>
              {pace ? <>
                <Headline>{money(pace.postedCents)}</Headline>
                <Text mono style={{ color: t.inkMuted, fontSize: 12 }}>of {money(pace.targetCents)} · {pace.targetLabel.toLowerCase()}</Text>
                {!hidden && <Meter fraction={pace.fillPct / 100} color={tone} />}
                <Text style={{ color: tone, fontSize: 14, fontWeight: "600" }}>
                  {pace.tone === "on_track" ? "On track" : pace.tone === "ahead" ? "Ahead of pace" : "Over budget"}
                  {pace.isPartial ? ` · ${money(pace.safeDailyBurnCents)}/day for ${pace.daysRemaining} days` : ""}
                </Text>
              </> : <Text style={{ color: t.inkMuted, fontSize: 15 }}>No spending target yet for this month.</Text>}
            </Card>
          </Pressable>

          <Pressable {...link("/finance/accounts", "Accounts and net worth")}>
            <Card>
              <Eyebrow>Net worth</Eyebrow>
              <Headline>{money(overview.netWorthCents)}</Headline>
              {trend && <>
                <Sparkline values={hidden ? [] : trend.values} color={trend.change >= 0 ? t.positive : t.negative} label="Net worth over the last 90 days" height={56} />
                <Text mono style={{ color: trend.change >= 0 ? t.positive : t.negative, fontSize: 12 }}>{trend.change >= 0 ? "+" : "-"}{money(Math.abs(trend.change))} since {dateLabel(trend.since)}</Text>
              </>}
            </Card>
          </Pressable>

          {overview.reviewCount > 0 && (
            <Pressable {...link("/finance/transactions", `${overview.reviewCount} transactions need a category`)}
              style={{ flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: t.warningBorder, backgroundColor: t.warningSurface }}>
              <Text style={{ color: t.warning, fontSize: 14, flex: 1 }}>{overview.reviewCount} transaction{overview.reviewCount === 1 ? "" : "s"} need{overview.reviewCount === 1 ? "s" : ""} a category</Text>
              <Text style={{ color: t.warning, fontSize: 18 }}>›</Text>
            </Pressable>
          )}

          <Section title="Explore">
            {FINANCE_VIEWS.map(view => (
              <Pressable key={view.key} {...link(view.href, view.title)}
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 60, paddingVertical: space.md, borderBottomWidth: 1, borderBottomColor: t.border, backgroundColor: pressed ? t.surfaceHover : "transparent" })}>
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Text style={{ color: t.ink, fontSize: 17, fontWeight: "600" }}>{view.title}</Text>
                    {view.key === "transactions" && overview.reviewCount > 0 ? <Pill label={String(overview.reviewCount)} tone="warning" /> : null}
                  </View>
                  <Text style={{ color: t.inkMuted, fontSize: 13 }}>{view.blurb}</Text>
                </View>
                <Text style={{ color: t.inkMuted, fontSize: 22 }}>›</Text>
              </Pressable>
            ))}
          </Section>
        </>;
      }}
    </FinanceScreen>
  );
}
