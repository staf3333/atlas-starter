import { useEffect, useState } from "react";
import { ActivityIndicator, RefreshControl, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { localDateKey, peopleCounts } from "atlas-life/analytics";
import { BranchesView } from "@/components/life/branches-view";
import { PeopleView } from "@/components/life/people-view";
import { TreeView } from "@/components/life/tree-view";
import { Text } from "@/components/text";
import { Button, Notice, Screen, ScreenHeader, TabStrip } from "@/components/ui";
import { useLifeStore } from "@/stores";
import { useTheme } from "@/theme";

type Tab = "tree" | "branches" | "people";

/** Life: the tree, the branches and roots behind it, and the people to follow up with. The day's quick actions live on Home. */
export default function Life() {
  const t = useTheme();
  const { view, focus, offline, loading, waiting, act, refresh } = useLifeStore();
  // `/life?tab=branches` or `people` opens that view directly, also when Life is already open.
  const params = useLocalSearchParams<{ tab?: string }>();
  const wanted = (["tree", "branches", "people"] as const).find(name => name === params.tab);
  const [tab, setTab] = useState<Tab>(wanted ?? "tree");
  useEffect(() => { if (wanted) setTab(wanted); }, [wanted]);
  const [refreshing, setRefreshing] = useState(false);

  if (!view) {
    return (
      <Screen>
        <ScreenHeader title="Life" />
        {loading ? <ActivityIndicator color={t.accent} /> : <>
          <Notice tone="bad">Could not reach the Atlas server.</Notice>
          <Button label="Retry" onPress={refresh} />
        </>}
      </Screen>
    );
  }

  const today = localDateKey();
  const overdue = peopleCounts(view.people, today).overdue;
  return (
    <Screen keyboard refreshControl={<RefreshControl refreshing={refreshing} tintColor={t.accent} onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false); }} />}>
      <ScreenHeader title="Life" />
      {(offline || waiting > 0) && (
        <Text mono style={{ color: t.inkMuted, fontSize: 12 }}>
          {offline ? "Offline. " : ""}{waiting > 0 ? `${waiting} change${waiting === 1 ? "" : "s"} waiting to sync` : "Showing saved data"}
        </Text>
      )}
      <TabStrip active={tab} onChange={setTab} tabs={[{ key: "tree", label: "Tree" }, { key: "branches", label: "Branches" }, { key: "people", label: "People", badge: overdue || undefined }]} />

      {/* The tree stays mounted so growth made elsewhere (Home, another device) plays when you come back to it. */}
      <View style={{ display: tab === "tree" ? "flex" : "none" }}><TreeView data={view} focus={focus ?? null} today={today} act={act} active={tab === "tree"} /></View>
      {tab === "branches" && <BranchesView data={view} focus={focus ?? null} today={today} act={act} />}
      {tab === "people" && <PeopleView data={view} today={today} act={act} />}
    </Screen>
  );
}
