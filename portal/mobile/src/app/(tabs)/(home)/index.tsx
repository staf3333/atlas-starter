import { useState } from "react";
import { RefreshControl, View } from "react-native";
import { HideToggle } from "@/components/hide-toggle";
import { NowCard } from "@/components/home/now-card";
import { WorkspaceCards } from "@/components/home/workspace-cards";
import { TodayEssentials } from "@/components/life/today-essentials";
import { Text } from "@/components/text";
import { Button, Eyebrow, Notice, Screen, ScreenHeader, Section } from "@/components/ui";
import { syncMessage } from "@/lib/sync-message";
import { useSync } from "@/stores/use-sync";
import { useTheme } from "@/theme";

/** Home: what to do now (timer, Top 3, roots, quick task), then a card for each workspace. */
export default function Home() {
  const t = useTheme();
  const { pending, offline, syncing, refreshAll } = useSync();
  const [refreshing, setRefreshing] = useState(false);
  const strip = syncMessage({ offline, pending });
  const date = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  return (
    <Screen keyboard refreshControl={<RefreshControl refreshing={refreshing} tintColor={t.accent} onRefresh={async () => { setRefreshing(true); await refreshAll(); setRefreshing(false); }} />}>
      <ScreenHeader title="Atlas" right={<HideToggle />} />
      <Eyebrow>{date}</Eyebrow>
      {strip && (
        <View style={{ gap: 8 }}>
          <Notice>{strip.text}</Notice>
          <Button variant="secondary" label={syncing ? "Refreshing…" : "Retry now"} onPress={refreshAll} disabled={syncing} />
        </View>
      )}
      <NowCard />
      <TodayEssentials />
      <Section title="Workspaces">
        <WorkspaceCards />
      </Section>
      <Text style={{ color: t.inkMuted, fontSize: 12, textAlign: "center" }}>Pull down to refresh everything.</Text>
    </Screen>
  );
}
