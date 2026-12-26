import { StyleSheet, View } from "react-native";
import { Text } from "@/components/text";
import Svg, { Circle, Line, Path, Rect } from "react-native-svg";
import { useTheme } from "@/theme";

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

/** Several lines on one scale, with an optional dashed goal line. Draws nothing for fewer than two points. */
export function LineChart({ lines, goal, height = 160, label }: { lines: { name: string; values: number[]; color: string }[]; goal?: number | null; height?: number; label: string }) {
  const t = useTheme();
  const width = 320, pad = 6;
  const all = lines.flatMap(line => line.values).concat(goal != null ? [goal] : []);
  if (lines.length === 0 || lines.every(line => line.values.length < 2)) return null;
  const min = Math.min(...all), max = Math.max(...all), span = max - min || 1;
  const y = (v: number) => height - pad - ((v - min) / span) * (height - pad * 2);
  return (
    <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" accessible accessibilityLabel={label}>
      {goal != null && <Line x1={pad} x2={width - pad} y1={y(goal)} y2={y(goal)} stroke={t.inkMuted} strokeWidth={1} strokeDasharray="4 4" />}
      {lines.map(line => {
        const x = (i: number) => pad + (i / (line.values.length - 1)) * (width - pad * 2);
        const path = line.values.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
        return <Path key={line.name} d={path} stroke={line.color} strokeWidth={2} fill="none" strokeLinejoin="round" strokeLinecap="round" />;
      })}
    </Svg>
  );
}

/** Two or more series side by side per label (for example the same month in two years). */
export function GroupedBars({ labels, series, height = 130, label }: { labels: string[]; series: { name: string; values: number[]; color: string }[]; height?: number; label: string }) {
  const t = useTheme();
  const width = 320, max = Math.max(1, ...series.flatMap(row => row.values));
  const group = width / Math.max(1, labels.length), bar = Math.max(2, (group - 6) / series.length);
  return (
    <View accessible accessibilityLabel={label}>
      <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
        {labels.map((_, i) => series.map((row, k) => {
          const h = Math.max(1, (row.values[i] / max) * (height - 4));
          return <Rect key={`${i}-${k}`} x={i * group + 3 + k * bar} y={height - h} width={bar - 1} height={h} rx={1.5} fill={row.color} />;
        }))}
      </Svg>
      <View style={{ flexDirection: "row" }}>{labels.map((name, i) => <Text key={i} mono style={{ flex: 1, textAlign: "center", fontSize: 10, color: t.inkMuted }} numberOfLines={1}>{name}</Text>)}</View>
    </View>
  );
}

/** One labelled horizontal bar; `fraction` is 0..1 of the track. */
export function BarRow({ label, value, fraction, color }: { label: string; value: string; fraction: number; color: string }) {
  const t = useTheme();
  return (
    <View style={s.bar} accessible accessibilityLabel={`${label} ${value}`}>
      <View style={s.barHead}><Text style={{ color: t.ink, fontSize: 15, flex: 1 }} numberOfLines={1}>{label}</Text><Text mono style={{ color: t.ink, fontSize: 14, fontWeight: "500" }}>{value}</Text></View>
      <View style={[s.track, { backgroundColor: t.surfaceInput, borderColor: t.border }]}><View style={{ width: `${Math.max(2, Math.min(100, fraction * 100))}%`, height: "100%", backgroundColor: color }} /></View>
    </View>
  );
}

const s = StyleSheet.create({
  bar: { gap: 6, paddingVertical: 4 },
  barHead: { flexDirection: "row", gap: 12, alignItems: "baseline" },
  track: { height: 8, borderRadius: 2, borderWidth: 1, overflow: "hidden" }
});
