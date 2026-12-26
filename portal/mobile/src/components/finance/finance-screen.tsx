import { useEffect, useState, type ReactNode } from "react";
import { AppState, RefreshControl, StyleSheet, View } from "react-native";
import { dateTimeLabel } from "atlas-finance/format";
import type { FinanceData } from "atlas-finance/data";
import { HideToggle } from "@/components/hide-toggle";
import { LoadState } from "@/components/load-state";
import { Text } from "@/components/text";
import { Screen, ScreenHeader } from "@/components/ui";
import { useFinanceStore } from "@/stores";
import { useTheme } from "@/theme";

/**
 * The frame every Finance screen shares: header with Hide, pull to refresh, the loading, offline and "update the app" states, and
 * the cover that keeps balances out of the iOS app switcher. Each screen just renders its content once the data is here.
 */
export function FinanceScreen({ title, back, children }: { title: string; back: { label: string; fallback: string } | true; children: (data: FinanceData) => ReactNode }) {
  const t = useTheme();
  const { state, savedAt, offline, unreadable, loading, refresh } = useFinanceStore();
  const [refreshing, setRefreshing] = useState(false);
  const [covered, setCovered] = useState(false);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", next => setCovered(next !== "active"));
    return () => subscription.remove();
  }, []);

  const data = state?.data ?? null;
  const updated = state?.metadata?.generated_at ?? data?.generated_at;
  return (
    <View style={{ flex: 1, backgroundColor: t.canvas }}>
      <Screen keyboard refreshControl={<RefreshControl refreshing={refreshing} tintColor={t.accent} onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false); }} />}>
        <ScreenHeader title={title} right={<HideToggle />} back={back} />
        {data ? <>
          <Text mono style={{ color: t.inkMuted, fontSize: 11 }}>
            {offline ? `Offline · saved ${savedAt ? dateTimeLabel(new Date(savedAt).toISOString()) : ""}` : `Updated ${updated ? dateTimeLabel(updated) : ""}`}
          </Text>
          {children(data)}
        </> : <LoadState what="finance data" loading={loading} unreadable={unreadable} onRetry={refresh} />}
      </Screen>
      {covered && <View style={[StyleSheet.absoluteFill, { backgroundColor: t.canvas }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />}
    </View>
  );
}
