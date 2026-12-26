import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { MobileFlowItem, MobileFlowModel, MobileFlowStage } from "atlas-finance/flows";
import { flowColor } from "@/lib/finance-flows";
import { usePrivacy } from "@/lib/privacy";
import { useColorScheme } from "react-native";
import { useTheme } from "@/lib/theme";

const pct = (item: { percentOfBasis: number }, hasBasis: boolean) => (hasBasis ? `${item.percentOfBasis.toFixed(1)}%` : "—");

function Row({ item, hasBasis, depth = 0, onPress, expandable, open }: { item: MobileFlowItem; hasBasis: boolean; depth?: number; onPress?: () => void; expandable?: boolean; open?: boolean }) {
  const t = useTheme();
  const { money } = usePrivacy();
  const scheme = useColorScheme() === "light" ? "light" : "dark";
  const body = (
    <View style={[s.row, { borderBottomColor: t.line, paddingLeft: depth * 16 }]}>
      <View style={[s.dot, { backgroundColor: flowColor(item.color, scheme, t.error) }]} />
      <Text style={{ color: t.fg, fontSize: 15, flex: 1 }}>{item.label}{expandable ? (open ? "  ▾" : "  ▸") : ""}</Text>
      <Text style={{ color: t.fg, fontSize: 15, fontWeight: "600" }}>{money(item.value, true)}</Text>
      <Text style={{ color: t.muted, fontSize: 13, width: 54, textAlign: "right" }}>{pct(item, hasBasis)}</Text>
    </View>
  );
  return onPress ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={onPress}>{body}</Pressable> : body;
}

function StageCard({ stage, basis, hasBasis }: { stage: MobileFlowStage; basis: string; hasBasis: boolean }) {
  const t = useTheme();
  const { money, hidden } = usePrivacy();
  const scheme = useColorScheme() === "light" ? "light" : "dark";
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <View style={[s.card, { borderColor: t.line, backgroundColor: t.card }]} accessible={false}>
      <View style={s.head}>
        <View style={[s.step, { backgroundColor: t.line }]}><Text style={{ color: t.fg, fontSize: 12, fontWeight: "700" }}>{stage.step}</Text></View>
        <Text style={{ color: t.fg, fontSize: 17, fontWeight: "600", flex: 1 }}>{stage.title}</Text>
        <Text style={{ color: t.fg, fontSize: 17, fontWeight: "600" }}>{money(stage.total, true)}</Text>
      </View>
      <View style={s.bar} accessibilityLabel={`${stage.title}: ${stage.items.map(i => `${i.label} ${hidden ? "hidden" : ""} ${pct(i, hasBasis)} of ${basis}`).join(", ")}`} accessible>
        {stage.items.map(item => <View key={item.id} style={{ flexGrow: Math.max(item.value, 0), flexBasis: 0, backgroundColor: flowColor(item.color, scheme, t.error) }} />)}
      </View>
      {stage.additions && stage.additions.length > 0 && (
        <Text style={{ color: t.muted, fontSize: 13 }}>{stage.additions.map(add => `+ ${add.label}: ${money(add.value, true)}`).join("   ")}</Text>
      )}
      {stage.items.map(item => item.children && item.children.length > 0 ? (
        <View key={item.id}>
          <Row item={item} hasBasis={hasBasis} expandable open={openId === item.id} onPress={() => setOpenId(openId === item.id ? null : item.id)} />
          {openId === item.id && item.children.map(child => <Row key={child.id} item={child} hasBasis={hasBasis} depth={1} />)}
        </View>
      ) : <Row key={item.id} item={item} hasBasis={hasBasis} />)}
    </View>
  );
}

/** The web app's staged cash-flow breakdown: one card per stage, with a proportional bar and a row per item. */
export function FlowStages({ model, hasBasis = true }: { model: MobileFlowModel; hasBasis?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ gap: 10 }}>
      {hasBasis && <Text style={{ color: t.muted, fontSize: 13 }}>Shares shown as % of {model.basis}</Text>}
      {model.stages.map(stage => <StageCard key={stage.id} stage={stage} basis={model.basis} hasBasis={hasBasis} />)}
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 14, gap: 10 },
  head: { flexDirection: "row", alignItems: "center", gap: 10 },
  step: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  bar: { height: 10, borderRadius: 5, overflow: "hidden", flexDirection: "row", gap: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, borderBottomWidth: StyleSheet.hairlineWidth },
  dot: { width: 10, height: 10, borderRadius: 5 }
});
