import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, AppState, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { dateLabel, dateTimeLabel, monthLabel } from "atlas-finance/format";
import { BarRow, Sparkline } from "@/components/charts";
import { Button, Chip, Section } from "@/components/ui";
import { categoryRows, initialMonth, limitGroups, monthsOf, netWorthTrend, paceFor, recentSpending, rowMerchant, rowNeedsReview, shiftMonth, transactionGroups, type Filter } from "@/lib/finance-view";
import { usePrivacy } from "@/lib/privacy";
import { useSession } from "@/lib/session";
import { useSchemeColor, useTheme } from "@/lib/theme";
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

  const shell = (body: React.ReactNode) => (
    <SafeAreaView style={s.screen}>
      <ScrollView contentContainerStyle={s.content} refreshControl={<RefreshControl refreshing={refreshing} tintColor={t.accent} onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false); }} />}>{body}</ScrollView>
      {covered && <View style={[StyleSheet.absoluteFill, { backgroundColor: t.bg }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />}
    </SafeAreaView>
  );

  if (!data) {
    return shell(<>
      <Text style={s.title}>Finance</Text>
      {loading ? <ActivityIndicator color={t.accent} />
        : unreadable ? <Text style={{ color: t.error, fontSize: 16 }}>This version of the app can't read the server's finance data. Update the app.</Text>
        : <><Text style={{ color: t.error, fontSize: 16 }}>Could not reach the Atlas server.</Text><Button label="Retry" onPress={refresh} /></>}
    </>);
  }

  const updated = state?.metadata?.generated_at ?? data.generated_at;
  const pace = paceFor(data, current);
  const toneColor = pace ? (pace.tone === "on_track" ? t.positive : pace.tone === "ahead" ? t.warning : t.error) : t.muted;
  const categories = categoryRows(data, current);
  const recent = recentSpending(data, current);
  const trend = netWorthTrend(data, 90);
  const snap = data.snapshot;

  return shell(<>
    <View style={s.head}>
      <Text style={s.title}>Finance</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={hidden ? "Show amounts" : "Hide amounts"} onPress={toggle} style={s.eye}>
        <Text style={{ color: t.accent, fontSize: 16 }}>{hidden ? "Show" : "Hide"}</Text>
      </Pressable>
    </View>
    <Text style={{ color: t.muted, fontSize: 13 }}>
      {offline ? `Offline · saved ${savedAt ? dateTimeLabel(new Date(savedAt).toISOString()) : ""}` : `Updated ${updated ? dateTimeLabel(updated) : ""}`}
    </Text>

    <View style={s.chips}>
      <Chip label="Spending" selected={tab === "spending"} onPress={() => setTab("spending")} />
      <Chip label="Accounts" selected={tab === "accounts"} onPress={() => setTab("accounts")} />
      <Chip label={data.review_inbox.total > 0 ? `Transactions · ${data.review_inbox.total}` : "Transactions"} selected={tab === "transactions"} onPress={() => setTab("transactions")} />
      <Chip label="Plan" selected={tab === "plan"} onPress={() => setTab("plan")} />
      <Chip label="Flows" selected={tab === "flows"} onPress={() => setTab("flows")} />
    </View>

    {tab === "spending" && <>
      <View style={s.monthRow}>
        <Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => setMonth(shiftMonth(months, current, -1))} style={s.step}><Text style={{ color: t.accent, fontSize: 22 }}>‹</Text></Pressable>
        <Text style={{ color: t.fg, fontSize: 18, fontWeight: "600" }}>{current ? monthLabel(current) : "No data"}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => setMonth(shiftMonth(months, current, 1))} style={s.step}><Text style={{ color: t.accent, fontSize: 22 }}>›</Text></Pressable>
      </View>

      {pace ? (
        <View style={[s.card, { borderColor: t.line, backgroundColor: t.card }]}>
          <Text style={s.eyebrow}>{pace.isPartial ? "Month to date" : "Month total"}</Text>
          <Text style={{ color: t.fg, fontSize: 36, fontWeight: "600" }}>{money(pace.postedCents)}</Text>
          <Text style={{ color: t.muted, fontSize: 15 }}>of {money(pace.targetCents)} · {pace.targetLabel.toLowerCase()}</Text>
          <View style={[s.track, { backgroundColor: t.line }]}><View style={{ width: `${Math.min(100, pace.fillPct)}%`, height: 8, borderRadius: 4, backgroundColor: toneColor }} /></View>
          <Text style={{ color: toneColor, fontSize: 15, fontWeight: "600" }}>
            {pace.tone === "on_track" ? "On track" : pace.tone === "ahead" ? "Ahead of pace" : "Over budget"}
            {pace.isPartial ? ` · ${money(pace.safeDailyBurnCents)}/day for ${pace.daysRemaining} days` : ""}
          </Text>
        </View>
      ) : <Text style={{ color: t.muted, fontSize: 15 }}>No spending target yet for this month.</Text>}

      <Section title="By category">
        {categories.length === 0 && <Text style={{ color: t.muted }}>No posted spending this month.</Text>}
        {categories.map(row => <BarRow key={row.name} label={row.name} value={money(row.cents)} fraction={row.fraction} color={scheme(row.color)} />)}
      </Section>

      <Section title="Recent">
        {recent.length === 0 && <Text style={{ color: t.muted }}>Nothing yet.</Text>}
        {recent.map(row => (
          <View key={row.id} style={[s.tx, { borderBottomColor: t.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.fg, fontSize: 16 }} numberOfLines={1}>{hidden ? "••••" : row.description}</Text>
              <Text style={{ color: t.muted, fontSize: 13 }}>{dateLabel(row.date)} · {row.category}{row.status === "uncleared" ? " · pending" : ""}</Text>
            </View>
            <Text style={{ color: t.fg, fontSize: 16 }}>{money(-row.amount_cents)}</Text>
          </View>
        ))}
      </Section>
    </>}

    {tab === "transactions" && (() => {
      const review = reviewState.value?.review ?? null;
      const { loading: reviewLoading, unreadable: reviewUnreadable } = reviewState;
      if (!review) {
        return reviewLoading ? <ActivityIndicator color={t.accent} />
          : reviewUnreadable ? <Text style={{ color: t.error, fontSize: 16 }}>This version of the app can't read the server's transactions. Update the app.</Text>
          : <><Text style={{ color: t.error, fontSize: 16 }}>Could not load transactions.</Text><Button label="Retry" onPress={reviewState.refresh} /></>;
      }
      const { groups, total } = transactionGroups(review, filter, query);
      const visible = limitGroups(groups, shown);
      return <>
        <View style={s.chips}>
          {([["review", "Needs review"], ["spending", "Spending"], ["all", "All"]] as const).map(([key, label]) =>
            <Chip key={key} label={label} selected={filter === key} onPress={() => { setFilter(key); setShown(PAGE); }} />)}
        </View>
        <TextInput value={query} onChangeText={value => { setQuery(value); setShown(PAGE); }} placeholder="Search description, category, account" placeholderTextColor={t.muted}
          autoCapitalize="none" autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing"
          style={[s.input, { color: t.fg, borderColor: t.line, backgroundColor: t.card }]} />
        {reviewState.offline && <Text style={{ color: t.muted, fontSize: 13 }}>Offline · showing saved transactions</Text>}
        <Text style={{ color: t.muted, fontSize: 13 }}>{total} transaction{total === 1 ? "" : "s"} · to change a category, use the web app</Text>
        {total === 0 && <Text style={{ color: t.muted, fontSize: 16 }}>{filter === "review" && !query ? "Nothing needs review." : "No matches."}</Text>}
        {visible.map(group => (
          <Section key={group.date} title={dateLabel(group.date)}>
            {group.rows.map(row => {
              const income = row.amount_cents > 0;
              return (
                <View key={row.id} style={[s.tx, { borderBottomColor: t.line }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.fg, fontSize: 16 }} numberOfLines={1}>{hidden ? "••••" : rowMerchant(row)}</Text>
                    <Text style={{ color: rowNeedsReview(row) ? t.warning : t.muted, fontSize: 13 }} numberOfLines={1}>
                      {rowNeedsReview(row) ? "Needs a category" : row.category} · {row.account}{row.pending ? " · pending" : ""}{row.edited ? " · edited" : ""}
                    </Text>
                  </View>
                  <Text style={{ color: income ? t.positive : t.fg, fontSize: 16 }}>{income ? "+" : ""}{money(income ? row.amount_cents : -row.amount_cents)}</Text>
                </View>
              );
            })}
          </Section>
        ))}
        {total > shown && <Button label={`Show more (${total - shown})`} onPress={() => setShown(value => value + PAGE)} />}
      </>;
    })()}

    {tab === "plan" && <PlanView data={data} />}
    {tab === "flows" && <FlowsView data={data} enabled={tab === "flows"} onSignedOut={signedOut} openBank={params.open === "bank"} />}

    {tab === "accounts" && <>
      <View style={[s.card, { borderColor: t.line, backgroundColor: t.card }]}>
        <Text style={s.eyebrow}>Net worth</Text>
        <Text style={{ color: t.fg, fontSize: 36, fontWeight: "600" }}>{money(snap.net_worth_cents)}</Text>
        {trend && <>
          <Sparkline values={hidden ? [] : trend.values} color={trend.change >= 0 ? t.positive : t.error} label="Net worth over the last 90 days" />
          <Text style={{ color: trend.change >= 0 ? t.positive : t.error, fontSize: 15 }}>{trend.change >= 0 ? "+" : "-"}{money(Math.abs(trend.change))} since {dateLabel(trend.since)}</Text>
        </>}
        <Text style={{ color: t.muted, fontSize: 13 }}>As of {dateLabel(snap.date)}</Text>
      </View>

      <Section title="Assets" hint={money(snap.assets_cents)}>
        {snap.assets.map(row => (
          <View key={`${row.provider}/${row.account}`} style={[s.tx, { borderBottomColor: t.line }]}>
            <View style={{ flex: 1 }}><Text style={{ color: t.fg, fontSize: 16 }}>{row.account}</Text><Text style={{ color: t.muted, fontSize: 13 }}>{row.provider}</Text></View>
            <Text style={{ color: t.fg, fontSize: 16 }}>{money(row.value_cents)}</Text>
          </View>
        ))}
      </Section>
      <Section title="Liabilities" hint={money(snap.liabilities_cents)}>
        {snap.liabilities.length === 0 && <Text style={{ color: t.muted }}>None.</Text>}
        {snap.liabilities.map(row => (
          <View key={`${row.provider}/${row.account}`} style={[s.tx, { borderBottomColor: t.line }]}>
            <View style={{ flex: 1 }}><Text style={{ color: t.fg, fontSize: 16 }}>{row.account}</Text><Text style={{ color: t.muted, fontSize: 13 }}>{row.provider}</Text></View>
            <Text style={{ color: t.fg, fontSize: 16 }}>{money(row.value_cents)}</Text>
          </View>
        ))}
      </Section>
    </>}
  </>);
}

const styles = (t: ReturnType<typeof useTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  content: { padding: 16, gap: 16, paddingBottom: 40 },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { color: t.fg, fontSize: 28, fontWeight: "700" },
  eye: { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "flex-end" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  monthRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  step: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 16, gap: 8 },
  eyebrow: { color: t.muted, fontSize: 13, textTransform: "uppercase", letterSpacing: 0.8 },
  track: { height: 8, borderRadius: 4 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, fontSize: 16 },
  tx: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth }
});
