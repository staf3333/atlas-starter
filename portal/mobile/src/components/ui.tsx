import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View, type ViewStyle } from "react-native";
import { router } from "expo-router";
import { MINI_TIMER_HEIGHT, MiniTimer, useMiniTimerVisible } from "@/components/mini-timer";
import { QuickButton } from "@/components/quick/quick-context";
import { haptic } from "@/lib/haptics";
import { SafeAreaView } from "react-native-safe-area-context";
import { Text } from "@/components/text";
import { radius, space, text as type, TOUCH, useTheme } from "@/theme";

/**
 * Page title with the web app's heavy rule underneath (`.nf-view-heading`). `back` adds a control above it for screens that open on top
 * of another: `true` means "Home"; an object names the screen it returns to and where to go if this one was opened directly.
 */
export function ScreenHeader({ title, right, back }: { title: string; right?: ReactNode; back?: boolean | { label: string; fallback: string } }) {
  const t = useTheme();
  const target = back === true ? { label: "Home", fallback: "/" } : back || null;
  const goBack = () => (router.canGoBack() ? router.back() : router.replace((target?.fallback ?? "/") as never));
  return (
    <View>
      {target && (
        <Pressable accessibilityRole="button" accessibilityLabel={`Back to ${target.label}`} onPress={goBack} hitSlop={8} style={s.back}>
          <Text style={{ color: t.accent, fontSize: 22, lineHeight: 24 }}>‹</Text>
          <Text style={{ color: t.accent, fontSize: type.row, fontWeight: "600" }}>{target.label}</Text>
        </Pressable>
      )}
      <View style={[s.header, { borderBottomColor: t.ruleHeavy }]}>
        <Text accessibilityRole="header" style={{ fontSize: 26, fontWeight: "700", letterSpacing: -0.9, lineHeight: 30, color: t.ink }}>{title}</Text>
        <View style={s.headerRight}>{right}<QuickButton /></View>
      </View>
    </View>
  );
}

/** A scrolling screen on the canvas with the standard 16pt gutter. While the focus timer runs, a mini player sits above the tab bar. */
export function Screen({ children, refreshControl, keyboard }: { children: ReactNode; refreshControl?: React.ReactElement<any>; keyboard?: boolean }) {
  const t = useTheme();
  const mini = useMiniTimerVisible();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.canvas }}>
      <ScrollView contentContainerStyle={[s.screen, mini && { paddingBottom: 40 + MINI_TIMER_HEIGHT }]} refreshControl={refreshControl as never} keyboardShouldPersistTaps={keyboard ? "handled" : undefined}>{children}</ScrollView>
      {mini && <MiniTimer />}
    </SafeAreaView>
  );
}

/** Mono, uppercase, tracked label (`.eyebrow`). */
export function Eyebrow({ children, color }: { children: ReactNode; color?: string }) {
  const t = useTheme();
  return <Text mono maxFontSizeMultiplier={1.3} style={{ fontSize: 11, fontWeight: "600", letterSpacing: 1.3, textTransform: "uppercase", color: color ?? t.inkMuted }}>{children}</Text>;
}

/** Big mono numerals (`.nf-headline`). */
export function Headline({ children, size = 34, color }: { children: ReactNode; size?: number; color?: string }) {
  const t = useTheme();
  return <Text mono maxFontSizeMultiplier={1.15} style={{ fontSize: size, fontWeight: "600", letterSpacing: -size * 0.04, lineHeight: size * 1.1, color: color ?? t.ink }}>{children}</Text>;
}

/** Numbers and amounts in running text: mono, tabular, same size as the surrounding text. */
export function Num({ children, size = type.row, color, weight = "500" }: { children: ReactNode; size?: number; color?: string; weight?: "400" | "500" | "600" | "700" }) {
  const t = useTheme();
  return <Text mono style={{ fontSize: size, fontWeight: weight, color: color ?? t.ink }}>{children}</Text>;
}

/** A flat bordered surface with the web's 6px corner (`.nf-card`). */
export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const t = useTheme();
  return <View style={[{ backgroundColor: t.surface, borderColor: t.border, borderWidth: 1, borderRadius: radius.md, padding: space.lg, gap: space.sm }, style]}>{children}</View>;
}

export function Section({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: space.sm }}>
      <View style={[s.sectionHead, { borderBottomColor: t.border }]}>
        <View accessibilityRole="header"><Eyebrow>{title}</Eyebrow></View>
        {hint ? <Text mono style={{ color: t.inkMuted, fontSize: 11 }}>{hint}</Text> : null}
      </View>
      {children}
    </View>
  );
}

type Variant = "primary" | "secondary" | "ink";

/** The web's three buttons: orange primary, neutral secondary, and the inverted "ink" button. */
export function Button({ label, onPress, disabled, variant = "primary" }: { label: string; onPress: () => void; disabled?: boolean; variant?: Variant }) {
  const t = useTheme();
  const look = variant === "primary" ? { bg: t.accentSolid, border: t.accentSolid, fg: "#ffffff" }
    : variant === "ink" ? { bg: t.btnInkBg, border: t.btnInkBg, fg: t.btnInkFg }
    : { bg: t.surfaceInput, border: t.borderStrong, fg: t.ink };
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} onPress={onPress} disabled={disabled}
      style={({ pressed }) => [s.button, { backgroundColor: pressed ? (variant === "primary" ? t.signalHover : variant === "ink" ? t.btnInkHover : t.surfaceHover) : look.bg, borderColor: look.border, opacity: disabled ? 0.48 : 1 }]}>
      <Text style={{ color: look.fg, fontSize: type.row, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

/** A tappable row with a checkbox, sized for thumbs. `tags` are small labels under the title; `trailing` is an extra control at the end. */
export function CheckRow({ label, detail, done, accent, onPress, tags, trailing }: {
  label: string; detail?: string; done: boolean; accent?: string; onPress: () => void;
  tags?: { text: string; tone: "neutral" | "bad" | "accent" }[]; trailing?: ReactNode;
}) {
  const t = useTheme();
  return (
    <View style={[s.row, { borderBottomColor: t.border }]}>
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: done }} accessibilityLabel={`${done ? "Reopen" : "Complete"}: ${label}`} onPress={() => { if (done) haptic.tick(); else haptic.success(); onPress(); }} style={s.rowMain} hitSlop={{ top: 6, bottom: 6, left: 6 }}>
        <View style={[s.box, { borderColor: done ? t.accentSolid : t.borderStrong, backgroundColor: done ? t.accentSolid : t.surfaceInput }]}>
          {done ? <Text style={{ color: "#fff", fontSize: 13, fontWeight: "700" }}>✓</Text> : null}
        </View>
        <View style={{ flex: 1, paddingVertical: 2 }}>
          <Text style={{ color: done ? t.inkMuted : t.ink, fontSize: type.row, textDecorationLine: done ? "line-through" : "none" }}>{label}</Text>
          {detail ? <Text style={{ color: accent ?? t.inkMuted, fontSize: type.small }}>{detail}</Text> : null}
          {tags && tags.length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 3 }}>
              {tags.map(tag => <Text key={tag.text} mono style={{ fontSize: 11, fontWeight: "600", color: tag.tone === "bad" ? t.negative : tag.tone === "accent" ? t.accent : t.inkMuted }}>{tag.text}</Text>)}
            </View>
          ) : null}
        </View>
      </Pressable>
      {trailing}
    </View>
  );
}

/** A selectable filter or option: neutral at rest, orange-tinted when selected (`.category-option[aria-pressed]`). */
export function Chip({ label, selected, color, onPress, disabled }: { label: string; selected?: boolean; color?: string; onPress?: () => void; disabled?: boolean }) {
  const t = useTheme();
  const tint = color ?? t.accent;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!selected, disabled: !!disabled }} onPress={onPress} disabled={disabled} hitSlop={4}
      style={[s.chip, { borderColor: selected ? (color ?? t.signalBorder) : t.borderStrong, backgroundColor: selected ? (color ? `${color}22` : t.signalSoft) : t.surfaceInput, opacity: disabled ? 0.6 : 1 }]}>
      <Text style={{ color: selected ? tint : t.inkSecondary, fontSize: type.body, fontWeight: selected ? "600" : "500" }}>{label}</Text>
    </Pressable>
  );
}

/** The web's section nav: muted labels, the active one in ink with a 2px orange underline (`.nf-navigation`). */
export function TabStrip<K extends string>({ tabs, active, onChange }: { tabs: { key: K; label: string; badge?: number }[]; active: K; onChange: (key: K) => void }) {
  const t = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[s.strip, { borderBottomColor: t.border }]} contentContainerStyle={{ gap: space.xs }}>
      {tabs.map(tab => {
        const on = tab.key === active;
        return (
          <Pressable key={tab.key} accessibilityRole="tab" accessibilityLabel={tab.badge ? `${tab.label}, ${tab.badge}` : tab.label} accessibilityState={{ selected: on }} onPress={() => onChange(tab.key)} style={s.tab}>
            <View style={s.tabInner}>
              <Text style={{ color: on ? t.ink : t.inkMuted, fontSize: type.row, fontWeight: on ? "600" : "500" }}>{tab.label}</Text>
              {tab.badge ? (
                <View style={[s.badge, { borderColor: on ? t.signalBorder : t.borderStrong, backgroundColor: on ? t.signalSoft : t.surfaceInput }]}>
                  <Text mono style={{ fontSize: 11, fontWeight: "600", color: on ? t.accent : t.inkSecondary }}>{tab.badge}</Text>
                </View>
              ) : null}
            </View>
            <View style={{ height: 2, borderRadius: 1, backgroundColor: on ? t.signal : "transparent" }} />
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** A small bordered mono status label (`.status`). */
export function Pill({ label, tone = "neutral" }: { label: string; tone?: "neutral" | "good" | "warning" | "bad" }) {
  const t = useTheme();
  const look = tone === "good" ? { bg: t.positiveSoft, border: t.positiveBorder, fg: t.positive }
    : tone === "warning" ? { bg: t.warningSurface, border: t.warningBorder, fg: t.warning }
    : tone === "bad" ? { bg: t.negativeSoft, border: t.negativeBorder, fg: t.negative }
    : { bg: t.surfaceInput, border: t.borderStrong, fg: t.inkSecondary };
  return (
    <View style={{ alignSelf: "flex-start", paddingHorizontal: 9, paddingVertical: 3, borderRadius: radius.sm, borderWidth: 1, backgroundColor: look.bg, borderColor: look.border }}>
      <Text mono style={{ fontSize: 11, fontWeight: "600", color: look.fg }}>{label}</Text>
    </View>
  );
}

/** The pace meter: a bordered inset track with a flat fill (`.nf-pace-track`). */
export function Meter({ fraction, color, height = 14 }: { fraction: number; color: string; height?: number }) {
  const t = useTheme();
  return (
    <View style={{ height, backgroundColor: t.canvas, borderColor: t.borderStrong, borderWidth: 1, borderRadius: 2, overflow: "hidden" }}>
      <View style={{ width: `${Math.max(0, Math.min(1, fraction)) * 100}%`, height: "100%", backgroundColor: color }} />
    </View>
  );
}

/** A warning note in the web's amber surface (`.notice.warning`). */
export function Notice({ children, tone = "warning" }: { children: ReactNode; tone?: "warning" | "bad" }) {
  const t = useTheme();
  const look = tone === "bad" ? { bg: t.negativeSoft, border: t.negativeBorder, fg: t.negative } : { bg: t.warningSurface, border: t.warningBorder, fg: t.warning };
  return (
    <View style={{ padding: space.md, borderRadius: radius.sm, borderWidth: 1, backgroundColor: look.bg, borderColor: look.border }}>
      <Text style={{ color: look.fg, fontSize: type.small, lineHeight: 19 }}>{children}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  back: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: TOUCH, alignSelf: "flex-start" },
  headerRight: { flexDirection: "row", alignItems: "center", gap: space.sm },
  header: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: space.md, paddingBottom: space.md, borderBottomWidth: 1 },
  screen: { padding: space.lg, gap: space.lg, paddingBottom: 40 },
  sectionHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingBottom: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  button: { minHeight: TOUCH, borderRadius: radius.sm, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 20 },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 48, paddingVertical: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  rowMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: space.md },
  box: { width: 22, height: 22, borderRadius: radius.sm, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  chip: { minHeight: 36, paddingHorizontal: space.md, borderWidth: 1, borderRadius: radius.sm, justifyContent: "center" },
  strip: { flexGrow: 0, borderBottomWidth: StyleSheet.hairlineWidth },
  tab: { minHeight: TOUCH, paddingHorizontal: space.sm, justifyContent: "flex-end" },
  tabInner: { flexDirection: "row", alignItems: "center", gap: 6, paddingBottom: 8 },
  badge: { minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: radius.sm, borderWidth: 1, alignItems: "center", justifyContent: "center" }
});
