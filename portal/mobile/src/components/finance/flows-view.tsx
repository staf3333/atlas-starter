import { useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View, useColorScheme } from "react-native";
import type { FinanceData } from "atlas-finance/data";
import { FlowStages } from "@/components/flow-stages";
import { GroupedBars } from "@/components/charts";
import { Button, Chip, Section } from "@/components/ui";
import { CHART_PALETTE, flowsModel, type FlowScale } from "@/lib/finance-flows";
import { usePrivacy } from "@/lib/privacy";
import { useTheme } from "@/lib/theme";
import { useFinanceSection } from "@/lib/use-finance-section";

export function FlowsView({ data, enabled, onSignedOut, openBank = false }: { data: FinanceData; enabled: boolean; onSignedOut: () => void; openBank?: boolean }) {
  const t = useTheme();
  const { hidden } = usePrivacy();
  const scheme = useColorScheme() === "light" ? "light" : "dark";
  const section = useFinanceSection("flows", enabled, onSignedOut);
  const [key, setKey] = useState<string | null>(null);
  const [scale, setScale] = useState<FlowScale>("total");
  const [subs, setSubs] = useState(false);
  const [showBank, setShowBank] = useState(openBank);
  const [showNotes, setShowNotes] = useState(false);
  const history = section.value?.history_flows ?? null;
  const model = useMemo(() => (history ? flowsModel(data, history, key, scale, subs) : null), [data, history, key, scale, subs]);
  const meta = { color: t.muted, fontSize: 13 };

  if (!section.value) {
    return section.loading ? <ActivityIndicator color={t.accent} />
      : section.unreadable ? <Text style={{ color: t.error, fontSize: 16 }}>This version of the app can't read the server's flow data. Update the app.</Text>
      : <><Text style={{ color: t.error, fontSize: 16 }}>Could not load flows.</Text><Button label="Retry" onPress={section.refresh} /></>;
  }
  if (!history || !model) return <Text style={{ color: t.muted, fontSize: 16 }}>Historical exports have not been imported.</Text>;

  const comparison = model.comparison;
  return <>
    {section.offline && <Text style={meta}>Offline · showing saved flows</Text>}
    <Text style={{ color: t.muted, fontSize: 14 }}>{model.intro}</Text>

    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
      {model.options.map(option => <Chip key={option.key} label={option.label} selected={option.key === model.activeKey} onPress={() => setKey(option.key)} />)}
    </ScrollView>
    <View style={s.wrap}>
      <Chip label="Period total" selected={scale === "total"} onPress={() => setScale("total")} />
      <Chip label="Average month" selected={scale === "month"} onPress={() => setScale("month")} />
      <Chip label="Subcategories" selected={subs} onPress={() => setSubs(value => !value)} />
    </View>

    <Section title="Where the money goes">
      {model.budget ? <FlowStages model={model.budget} /> : <Text style={{ color: t.warning, fontSize: 15 }}>{model.budgetProblem}</Text>}
      {scale === "month" && model.partialMonths.length > 0 && <Text style={meta}>Averaged over the period's months ({model.partialMonths.join(", ")} partial).</Text>}
      <Chip label={showNotes ? "Hide assumptions" : "About these numbers"} onPress={() => setShowNotes(value => !value)} />
      {showNotes && <Text style={{ color: t.warning, fontSize: 14 }}>{model.assumptions}</Text>}
    </Section>

    {comparison && (
      <Section title={comparison.isYtd ? "YTD monthly spending" : "Matched monthly spending"}>
        {hidden ? <Text style={meta}>Chart hidden while amounts are hidden.</Text> : <>
          <GroupedBars labels={comparison.labels} label="Monthly spending by year"
            series={[{ name: String(comparison.beforeYear), values: comparison.before, color: CHART_PALETTE[scheme][0] }, { name: String(comparison.afterYear), values: comparison.after, color: CHART_PALETTE[scheme][1] }]} />
          <View style={s.wrap}>
            <Text style={{ color: CHART_PALETTE[scheme][0], fontSize: 13 }}>● {comparison.beforeYear}</Text>
            <Text style={{ color: CHART_PALETTE[scheme][1], fontSize: 13 }}>● {comparison.afterYear}</Text>
          </View>
          {[...new Set(comparison.partialNotes.filter(Boolean))].map(note => <Text key={note} style={meta}>{note}</Text>)}
        </>}
      </Section>
    )}

    <Section title="Bank cash routing">
      <Chip label={showBank ? "Hide" : "Show"} onPress={() => setShowBank(value => !value)} />
      {showBank && <>
        <FlowStages model={model.bank} />
        <Text style={meta}>Actual bank movements, including transfers, card settlements and asset-sale funding. These are not all earnings or purchases.</Text>
      </>}
    </Section>
  </>;
}

const s = StyleSheet.create({
  chips: { flexDirection: "row", gap: 8, paddingVertical: 2 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" }
});
