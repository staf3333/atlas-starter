import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, AppState, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { Text, TextInput } from "@/components/text";
import { useLocalSearchParams } from "expo-router";
import { dateLabel, dateTimeLabel, monthLabel } from "atlas-finance/format";
import { BarRow, Sparkline } from "@/components/charts";
import { Button, Card, Chip, Eyebrow, Headline, Meter, Notice, Num, Screen, ScreenHeader, Section, TabStrip } from "@/components/ui";
import { categoryRows, initialMonth, limitGroups, monthsOf, netWorthTrend, paceFor, recentSpending, rowMerchant, rowNeedsReview, shiftMonth, transactionGroups, type Filter } from "@/lib/finance-view";
import { usePrivacy } from "@/lib/privacy";
import { useSession } from "@/lib/session";
import { useSchemeColor, useTheme } from "@/theme";
import { useFinance } from "@/lib/use-finance";
import { useFinanceSection } from "@/lib/use-finance-section";
import { FlowsView } from "@/components/finance/flows-view";
import { PlanView } from "@/components/finance/plan-view";

type Tab = "spending" | "accounts" | "transactions" | "plan" | "flows";
const TABS: Tab[] = ["spending", "accounts", "transactions", "plan", "flows"];
const PAGE = 60;

export default function Finance() {
  const t = useTheme();
  const scheme = useSchemeColor();
  const { signedOut } = useSession();
  const { hidden, toggle, money } = usePrivacy();
  const { state, savedAt, offline, unreadable, loading, refresh } = useFinance(signedOut);
  // `/finance?tab=transactions` opens that view directly (deep links, notifications later).
  const params = useLocalSearchParams<{ tab?: string; open?: string }>();
  const [tab, setTab] = useState<Tab>(TABS.includes(params.tab as Tab) ? (params.tab as Tab) : "spending");
  // A deep link to another view while this screen is already open should switch to it.
  useEffect(() => { if (TABS.includes(params.tab as Tab)) setTab(params.tab as Tab); }, [params.tab]);
  const [month, setMonth] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [covered, setCovered] = useState(false);
  const [filter, setFilter] = useState<Filter>("review");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const reviewState = useFinanceSection("review", tab === "transactions", signedOut);
  const s = styles(t);

  // Balances must never appear in the iOS app switcher snapshot.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", next => setCovered(next !== "active"));
    return () => subscription.remove();
  }, []);

  const data = state?.data ?? null;
  const months = useMemo(() => (data ? monthsOf(data) : []), [data]);
  const current = month ?? (data ? initialMonth(data) : "");

  const hideButton = (
    <Pressable accessibilityRole="button" accessibilityLabel={hidden ? "Show amounts" : "Hide amounts"} onPress={toggle}
      style={[s.eye, { backgroundColor: hidden ? t.signalSoft : t.surfaceInput, borderColor: hidden ? t.signalBorder : t.border }]}>
      <Text style={{ color: hidden ? t.accent : t.inkSecondary, fontSize: 12, fontWeight: "600" }}>{hidden ? "Hidden" : "Hide"}</Text>
    </Pressable>
  );

  const shell = (body: React.ReactNode) => (
    <View style={{ flex: 1, backgroundColor: t.canvas }}>
      <Screen refreshControl={<RefreshControl refreshing={refreshing} tintColor={t.accent} onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false); }} />}>
        <ScreenHeader title="Finance" right={hideButton} />
        {body}
      </Screen>
      {covered && <View style={[StyleSheet.absoluteFill, { backgroundColor: t.canvas }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />}
    </View>
  );

  if (!data) {
    return shell(<>
      {loading ? <ActivityIndicator color={t.accent} />
        : unreadable ? <Notice tone="bad">This version of the app can't read the server's finance data. Update the app.</Notice>
        : <><Notice tone="bad">Could not reach the Atlas server.</Notice><Button label="Retry" onPress={refresh} /></>}
    </>);
  }

  const updated = state?.metadata?.generated_at ?? data.generated_at;
  const pace = paceFor(data, current);
  const toneColor = pace ? (pace.tone === "on_track" ? t.positive : pace.tone === "ahead" ? t.signal : t.negative) : t.inkMuted;
  const categories = categoryRows(data, current);
  const recent = recentSpending(data, current);
  const trend = netWorthTrend(data, 90);
  const snap = data.snapshot;
  const mask = "••••";

  const amountRow = (key: string, title: string, sub: string, value: string) => (
    <View key={key} style={[s.tx, { borderBottomColor: t.border }]}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.ink, fontSize: 15 }} numberOfLines={1}>{title}</Text>
        <Text style={{ color: t.inkMuted, fontSize: 13 }} numberOfLines={1}>{sub}</Text>
      </View>
      <Num>{value}</Num>
    </View>
  );

  return shell(<>
    <Text mono style={{ color: t.inkMuted, fontSize: 11 }}>
      {offline ? `Offline · saved ${savedAt ? dateTimeLabel(new Date(savedAt).toISOString()) : ""}` : `Updated ${updated ? dateTimeLabel(updated) : ""}`}
    </Text>

    <TabStrip active={tab} onChange={setTab} tabs={[
      { key: "spending", label: "Spending" }, { key: "accounts", label: "Accounts" },
      { key: "transactions", label: "Transactions", badge: data.review_inbox.total || undefined },
      { key: "plan", label: "Plan" }, { key: "flows", label: "Flows" }
    ]} />

    {tab === "spending" && <>
      <View style={s.monthRow}>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => setMonth(shiftMonth(months, current, -1))} style={s.step}><Text style={{ color: t.accent, fontSize: 24 }}>‹</Text></Pressable>
        <Text style={{ color: t.ink, fontSize: 17, fontWeight: "600" }}>{current ? monthLabel(current) : "No data"}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => setMonth(shiftMonth(months, current, 1))} style={s.step}><Text style={{ color: t.accent, fontSize: 24 }}>›</Text></Pressable>
      </View>

      {pace ? (
        <Card>
          <Eyebrow>{pace.isPartial ? "Month to date" : "Month total"}</Eyebrow>
          <Headline>{money(pace.postedCents)}</Headline>
          <Text mono style={{ color: t.inkMuted, fontSize: 12 }}>of {money(pace.targetCents)} · {pace.targetLabel.toLowerCase()}</Text>
          <Meter fraction={pace.fillPct / 100} color={toneColor} />
          <Text style={{ color: toneColor, fontSize: 14, fontWeight: "600" }}>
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
        {recent.map(row => amountRow(row.id, hidden ? mask : row.description, `${dateLabel(row.date)} · ${row.category}${row.status === "uncleared" ? " · pending" : ""}`, money(-row.amount_cents)))}
      </Section>
    </>}

    {tab === "transactions" && (() => {
      const review = reviewState.value?.review ?? null;
      const { loading: reviewLoading, unreadable: reviewUnreadable } = reviewState;
      if (!review) {
        return reviewLoading ? <ActivityIndicator color={t.accent} />
          : reviewUnreadable ? <Notice tone="bad">This version of the app can't read the server's transactions. Update the app.</Notice>
          : <><Notice tone="bad">Could not load transactions.</Notice><Button label="Retry" onPress={reviewState.refresh} /></>;
      }
      const { groups, total } = transactionGroups(review, filter, query);
      const visible = limitGroups(groups, shown);
      return <>
        <View style={s.chips}>
          {([["review", "Needs review"], ["spending", "Spending"], ["all", "All"]] as const).map(([key, label]) =>
            <Chip key={key} label={label} selected={filter === key} onPress={() => { setFilter(key); setShown(PAGE); }} />)}
        </View>
        <TextInput value={query} onChangeText={value => { setQuery(value); setShown(PAGE); }} placeholder="Search description, category, account"
          autoCapitalize="none" autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing"
          style={[s.input, { color: t.ink, borderColor: t.borderStrong, backgroundColor: t.surfaceInput }]} />
        {reviewState.offline && <Text mono style={{ color: t.inkMuted, fontSize: 12 }}>Offline · showing saved transactions</Text>}
        <Text mono style={{ color: t.inkMuted, fontSize: 12 }}>{total} transaction{total === 1 ? "" : "s"} · to change a category, use the web app</Text>
        {total === 0 && <Text style={{ color: t.inkMuted, fontSize: 16 }}>{filter === "review" && !query ? "Nothing needs review." : "No matches."}</Text>}
        {visible.map(group => (
          <Section key={group.date} title={dateLabel(group.date)}>
            {group.rows.map(row => {
              const income = row.amount_cents > 0;
              return (
                <View key={row.id} style={[s.tx, { borderBottomColor: t.border }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.ink, fontSize: 15 }} numberOfLines={1}>{hidden ? mask : rowMerchant(row)}</Text>
                    <Text style={{ color: rowNeedsReview(row) ? t.warning : t.inkMuted, fontSize: 13 }} numberOfLines={1}>
                      {rowNeedsReview(row) ? "Needs a category" : row.category} · {row.account}{row.pending ? " · pending" : ""}{row.edited ? " · edited" : ""}
                    </Text>
                  </View>
                  <Num color={income ? t.positive : t.ink}>{income ? "+" : ""}{money(income ? row.amount_cents : -row.amount_cents)}</Num>
                </View>
              );
            })}
          </Section>
        ))}
        {total > shown && <Button variant="secondary" label={`Show more (${total - shown})`} onPress={() => setShown(value => value + PAGE)} />}
      </>;
    })()}

    {tab === "plan" && <PlanView data={data} />}
    {tab === "flows" && <FlowsView data={data} enabled={tab === "flows"} onSignedOut={signedOut} openBank={params.open === "bank"} />}

    {tab === "accounts" && <>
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
        {snap.assets.map(row => amountRow(`${row.provider}/${row.account}`, row.account, row.provider, money(row.value_cents)))}
      </Section>
      <Section title="Liabilities" hint={money(snap.liabilities_cents)}>
        {snap.liabilities.length === 0 && <Text style={{ color: t.inkMuted }}>None.</Text>}
        {snap.liabilities.map(row => amountRow(`${row.provider}/${row.account}`, row.account, row.provider, money(row.value_cents)))}
      </Section>
    </>}
  </>);
}

const styles = (t: ReturnType<typeof useTheme>) => StyleSheet.create({
  eye: { minHeight: 34, paddingHorizontal: 11, borderRadius: 4, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  monthRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  step: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 4, paddingHorizontal: 12, fontSize: 16 },
  tx: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth }
});
