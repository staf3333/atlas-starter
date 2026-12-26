import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { useTheme } from "@/lib/theme";

/** A line through `values`, scaled to the box. Empty or single-point series draw nothing. */
export function Sparkline({ values, color, width = 320, height = 72, label }: { values: number[]; color: string; width?: number; height?: number; label: string }) {
  if (values.length < 2) return null;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1, pad = 4;
  const x = (i: number) => pad + (i / (values.length - 1)) * (width - pad * 2);
  const y = (v: number) => height - pad - ((v - min) / span) * (height - pad * 2);
  const path = values.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" accessibilityLabel={label} accessible>
      <Path d={path} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />
      <Circle cx={x(values.length - 1)} cy={y(values.at(-1)!)} r={3.5} fill={color} />
    </Svg>
  );
}

/** One labelled horizontal bar; `fraction` is 0..1 of the track. */
export function BarRow({ label, value, fraction, color }: { label: string; value: string; fraction: number; color: string }) {
  const t = useTheme();
  return (
    <View style={s.bar} accessible accessibilityLabel={`${label} ${value}`}>
      <View style={s.barHead}><Text style={{ color: t.fg, fontSize: 15, flex: 1 }} numberOfLines={1}>{label}</Text><Text style={{ color: t.fg, fontSize: 15 }}>{value}</Text></View>
      <View style={[s.track, { backgroundColor: t.line }]}><View style={{ width: `${Math.max(2, Math.min(100, fraction * 100))}%`, height: 6, borderRadius: 3, backgroundColor: color }} /></View>
    </View>
  );
}

const s = StyleSheet.create({
  bar: { gap: 6, paddingVertical: 4 },
  barHead: { flexDirection: "row", gap: 12, alignItems: "baseline" },
  track: { height: 6, borderRadius: 3 }
});
