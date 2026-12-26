import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "@/lib/theme";

export function Button({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled}
      style={{ minHeight: 44, borderRadius: 12, backgroundColor: t.accent, alignItems: "center", justifyContent: "center", paddingHorizontal: 20, opacity: disabled ? 0.5 : 1 }}>
      <Text style={{ color: "#fff", fontSize: 16, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

export function Section({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 8 }}>
      <View style={s.sectionHead}>
        <Text style={{ color: t.muted, fontSize: 13, textTransform: "uppercase", letterSpacing: 0.8 }}>{title}</Text>
        {hint ? <Text style={{ color: t.muted, fontSize: 13 }}>{hint}</Text> : null}
      </View>
      {children}
    </View>
  );
}

/** A tappable row with a checkbox, sized for thumbs (44pt minimum). */
export function CheckRow({ label, detail, done, accent, onPress }: { label: string; detail?: string; done: boolean; accent?: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: done }} onPress={onPress}
      style={[s.row, { borderBottomColor: t.line }]}>
      <View style={[s.box, { borderColor: done ? t.accent : t.muted, backgroundColor: done ? t.accent : "transparent" }]}>
        {done ? <Text style={{ color: "#fff", fontSize: 14, fontWeight: "700" }}>✓</Text> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: done ? t.muted : t.fg, fontSize: 16, textDecorationLine: done ? "line-through" : "none" }}>{label}</Text>
        {detail ? <Text style={{ color: accent ?? t.muted, fontSize: 13 }}>{detail}</Text> : null}
      </View>
    </Pressable>
  );
}

export function Chip({ label, selected, color, onPress, disabled }: { label: string; selected?: boolean; color?: string; onPress?: () => void; disabled?: boolean }) {
  const t = useTheme();
  const tint = color ?? t.accent;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected, disabled: !!disabled }} onPress={onPress} disabled={disabled}
      style={[s.chip, { borderColor: selected ? tint : t.line, backgroundColor: selected ? `${tint}22` : "transparent", opacity: disabled ? 0.6 : 1 }]}>
      <Text style={{ color: selected ? tint : t.muted, fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  sectionHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  box: { width: 24, height: 24, borderRadius: 7, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  chip: { minHeight: 36, paddingHorizontal: 12, borderWidth: 1, borderRadius: 18, justifyContent: "center" }
});
