import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "@/components/text";
import { Card, Num } from "@/components/ui";
import type { MobileFlowItem, MobileFlowModel, MobileFlowStage } from "atlas-finance/flows";
import { flowColor } from "@/lib/finance-flows";
import { usePrivacy } from "@/lib/privacy";
import { useTheme } from "@/theme";

const pct = (item: { percentOfBasis: number }, hasBasis: boolean) => (hasBasis ? `${item.percentOfBasis.toFixed(1)}%` : "—");

function Row({ item, hasBasis, depth = 0, onPress, expandable, open }: { item: MobileFlowItem; hasBasis: boolean; depth?: number; onPress?: () => void; expandable?: boolean; open?: boolean }) {
  const t = useTheme();
  const { money } = usePrivacy();
  const scheme = t.scheme;
  const body = (
    <View style={[s.row, { borderBottomColor: t.border, paddingLeft: depth * 16 }]}>
      <View style={[s.dot, { backgroundColor: flowColor(item.color, scheme, t.negative) }]} />
      <Text style={{ color: t.ink, fontSize: 15, flex: 1 }}>{item.label}{expandable ? (open ? "  ▾" : "  ▸") : ""}</Text>
      <Num weight="600">{money(item.value, true)}</Num>
      <Text mono style={{ color: t.inkMuted, fontSize: 12, width: 54, textAlign: "right" }}>{pct(item, hasBasis)}</Text>
    </View>
  );
  return onPress ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={onPress}>{body}</Pressable> : body;
}

function StageCard({ stage, basis, hasBasis }: { stage: MobileFlowStage; basis: string; hasBasis: boolean }) {
  const t = useTheme();
  const { money, hidden } = usePrivacy();
  const scheme = t.scheme;
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <Card style={{ gap: 10, padding: 14 }}>
      <View style={s.head}>
        <View style={[s.step, { backgroundColor: t.border }]}><Text style={{ color: t.ink, fontSize: 12, fontWeight: "700" }}>{stage.step}</Text></View>
        <Text style={{ color: t.ink, fontSize: 17, fontWeight: "600", flex: 1 }}>{stage.title}</Text>
        <Num size={17} weight="600">{money(stage.total, true)}</Num>
      </View>
      <View style={s.bar} accessibilityLabel={`${stage.title}: ${stage.items.map(i => `${i.label} ${hidden ? "hidden" : ""} ${pct(i, hasBasis)} of ${basis}`).join(", ")}`} accessible>
        {stage.items.map(item => <View key={item.id} style={{ flexGrow: Math.max(item.value, 0), flexBasis: 0, backgroundColor: flowColor(item.color, scheme, t.negative) }} />)}
      </View>
      {stage.additions && stage.additions.length > 0 && (
        <Text style={{ color: t.inkMuted, fontSize: 13 }}>{stage.additions.map(add => `+ ${add.label}: ${money(add.value, true)}`).join("   ")}</Text>
      )}
      {stage.items.map(item => item.children && item.children.length > 0 ? (
        <View key={item.id}>
          <Row item={item} hasBasis={hasBasis} expandable open={openId === item.id} onPress={() => setOpenId(openId === item.id ? null : item.id)} />
          {openId === item.id && item.children.map(child => <Row key={child.id} item={child} hasBasis={hasBasis} depth={1} />)}
        </View>
      ) : <Row key={item.id} item={item} hasBasis={hasBasis} />)}
    </Card>
  );
}

/** The web app's staged cash-flow breakdown: one card per stage, with a proportional bar and a row per item. */
export function FlowStages({ model, hasBasis = true }: { model: MobileFlowModel; hasBasis?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ gap: 10 }}>
      {hasBasis && <Text mono style={{ color: t.inkMuted, fontSize: 12 }}>Shares shown as % of {model.basis}</Text>}
      {model.stages.map(stage => <StageCard key={stage.id} stage={stage} basis={model.basis} hasBasis={hasBasis} />)}
    </View>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 10 },
  step: { width: 24, height: 24, borderRadius: 4, alignItems: "center", justifyContent: "center" },
  bar: { height: 10, borderRadius: 2, overflow: "hidden", flexDirection: "row", gap: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, borderBottomWidth: StyleSheet.hairlineWidth },
  dot: { width: 10, height: 10, borderRadius: 2 }
});
