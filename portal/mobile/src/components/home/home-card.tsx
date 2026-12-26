import { router, type Href } from "expo-router";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { Text } from "@/components/text";
import { Num, Pill } from "@/components/ui";
import type { CardStatus, Tone } from "@/lib/home";
import type { Workspace } from "@/lib/workspaces";
import { radius, space, useTheme } from "@/theme";

export function StatRow({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: space.md, paddingVertical: 3 }}>
      <Text style={{ color: t.inkSecondary, fontSize: 13, flex: 1 }}>{label}</Text>
      <View style={{ flexShrink: 1, maxWidth: "62%" }}><Num size={12} color={t.ink}>{value}</Num></View>
    </View>
  );
}

/**
 * A workspace's card on Home: its name and a one-line state, a few facts, and "Open". It owns its own loading and failure
 * states, so a workspace that cannot be read shows that and leaves every other card alone.
 */
export function HomeCard({ workspace, status, badge, children }: { workspace: Workspace; status: CardStatus; badge?: { label: string; tone: Tone }; children?: ReactNode }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Open ${workspace.title}`} onPress={() => router.push(workspace.href as Href)}
      style={({ pressed }) => ({ backgroundColor: pressed ? t.surfaceHover : t.surface, borderColor: t.border, borderWidth: 1, borderRadius: radius.md, overflow: "hidden" })}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, paddingHorizontal: space.lg, borderBottomWidth: 1, borderBottomColor: t.border }}>
        <Text style={{ color: t.ink, fontSize: 17, fontWeight: "700", letterSpacing: -0.3, flex: 1 }}>{workspace.title}</Text>
        {status === "ready" && badge ? <Pill label={badge.label} tone={badge.tone} /> : null}
        {status === "unavailable" ? <Pill label="Unavailable" tone="warning" /> : null}
      </View>
      <View style={{ padding: space.lg, gap: 6 }}>
        {status === "loading" && <Text style={{ color: t.inkMuted, fontSize: 13 }}>Loading…</Text>}
        {status === "unavailable" && <Text style={{ color: t.inkMuted, fontSize: 13 }}>Couldn't load. Pull down to retry.</Text>}
        {status === "ready" && children}
      </View>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", paddingVertical: 10, paddingHorizontal: space.lg, backgroundColor: t.surfaceInput, borderTopWidth: 1, borderTopColor: t.border }}>
        <Text style={{ color: t.accent, fontSize: 13, fontWeight: "600" }}>Open {workspace.title} →</Text>
      </View>
    </Pressable>
  );
}
