import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { dateLabel } from "atlas-finance/format";
import { LoadState } from "@/components/load-state";
import { Text, TextInput } from "@/components/text";
import { Button, Chip, Num, Section } from "@/components/ui";
import { limitGroups, MASK, rowMerchant, rowNeedsReview, transactionGroups, type Filter } from "@/lib/finance-view";
import { usePrivacy } from "@/lib/privacy";
import { useSession } from "@/lib/session";
import { useFinanceSection } from "@/lib/use-finance-section";
import { useTheme } from "@/theme";

const PAGE = 60;
const FILTERS = [["review", "Needs review"], ["spending", "Spending"], ["all", "All"]] as const;

/** The ledger from the review section: filters, search, and day groups. Changing a category is done in the web app. */
export function TransactionsView() {
  const t = useTheme();
  const { signedOut } = useSession();
  const { hidden, money } = usePrivacy();
  const section = useFinanceSection("review", true, signedOut);
  const [filter, setFilter] = useState<Filter>("review");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const review = section.value?.review ?? null;
  if (!review) return <LoadState what="transactions" loading={section.loading} unreadable={section.unreadable} onRetry={section.refresh} />;

  const { groups, total } = transactionGroups(review, filter, query);
  const visible = limitGroups(groups, shown);
  return <>
    <View style={s.chips}>{FILTERS.map(([key, label]) => <Chip key={key} label={label} selected={filter === key} onPress={() => { setFilter(key); setShown(PAGE); }} />)}</View>
    <TextInput value={query} onChangeText={value => { setQuery(value); setShown(PAGE); }} placeholder="Search description, category, account" accessibilityLabel="Search transactions"
      autoCapitalize="none" autoCorrect={false} returnKeyType="search" clearButtonMode="while-editing"
      style={[s.input, { color: t.ink, borderColor: t.borderStrong, backgroundColor: t.surfaceInput }]} />
    {section.offline && <Text mono style={{ color: t.inkMuted, fontSize: 12 }}>Offline · showing saved transactions</Text>}
    <Text mono style={{ color: t.inkMuted, fontSize: 12 }}>{total} transaction{total === 1 ? "" : "s"} · to change a category, use the web app</Text>
    {total === 0 && <Text style={{ color: t.inkMuted, fontSize: 16 }}>{filter === "review" && !query ? "Nothing needs review. Every transaction has a category." : "No transactions match."}</Text>}
    {visible.map(group => (
      <Section key={group.date} title={dateLabel(group.date)}>
        {group.rows.map(row => {
          const income = row.amount_cents > 0;
          return (
            <View key={row.id} style={[s.tx, { borderBottomColor: t.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.ink, fontSize: 15 }} numberOfLines={1}>{hidden ? MASK : rowMerchant(row)}</Text>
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
}

const s = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 4, paddingHorizontal: 12, fontSize: 16 },
  tx: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth }
});
