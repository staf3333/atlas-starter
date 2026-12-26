import { useState } from "react";
import { ActivityIndicator, RefreshControl, StyleSheet, View } from "react-native";
import { Text } from "@/components/text";
import { activeBranches, lastTouchedLabel, localDateKey, nextAction, openTasks, peopleGroups } from "atlas-life/analytics";
import { TodayEssentials } from "@/components/life/today-essentials";
import { TreeView } from "@/components/life/tree-view";
import { Button, Card, CheckRow, Notice, Screen, ScreenHeader, Section, TabStrip } from "@/components/ui";
import { useTheme, useLifeColor } from "@/theme";
import { useLifeStore } from "@/stores";

export default function Life() {
  const t = useTheme();
  const tint = useLifeColor();
  const { view, focus, offline, loading, waiting, act, refresh } = useLifeStore();
  const [message, setMessage] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<"tree" | "today">("tree");

  const run = async (action: Parameters<typeof act>[0]) => setMessage(await act(action));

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
  const branches = activeBranches(view);
  const people = peopleGroups(view.people, "all", today).slice(0, 3).filter(group => group.people.length > 0);

  return (
    <Screen keyboard refreshControl={<RefreshControl refreshing={refreshing} tintColor={t.accent} onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false); }} />}>
        <ScreenHeader title="Life" />
        {(offline || waiting > 0) && (
          <Text mono style={{ color: t.inkMuted, fontSize: 12 }}>
            {offline ? "Offline. " : ""}{waiting > 0 ? `${waiting} change${waiting === 1 ? "" : "s"} waiting to sync` : "Showing saved data"}
          </Text>
        )}
        {message && <Notice tone="bad">{message}</Notice>}
        <TabStrip active={tab} onChange={setTab} tabs={[{ key: "tree", label: "Tree" }, { key: "today", label: "Today" }]} />

        <View style={{ display: tab === "tree" ? "flex" : "none" }}><TreeView data={view} focus={focus ?? null} today={today} act={act} active={tab === "tree"} /></View>

        {tab === "today" && <>
        <TodayEssentials />

        <Section title="Branches">
          {branches.map(branch => {
            const next = nextAction(view, branch.id);
            return (
              <Card key={branch.id} style={{ gap: 4, padding: 12 }}>
                <View style={s.cardHead}>
                  <View style={[s.dot, { backgroundColor: tint(branch.color) }]} />
                  <Text style={{ color: t.ink, fontSize: 16, fontWeight: "600", flex: 1 }}>{branch.name}</Text>
                  <Text mono style={{ color: t.inkMuted, fontSize: 11 }}>{openTasks(view, branch.id).length} open · {lastTouchedLabel(branch.last_touched, today)}</Text>
                </View>
                {next
                  ? <CheckRow label={next.title} detail="Next action" done={next.done} onPress={() => run({ action: "complete_task", id: next.id, done: true, date: today })} />
                  : <Text style={{ color: t.inkMuted }}>No open tasks.</Text>}
              </Card>
            );
          })}
        </Section>

        {people.length > 0 && (
          <Section title="People">
            {people.map(group => (
              <View key={group.key}>
                <Text style={{ color: group.key === "overdue" ? t.negative : t.inkMuted, fontSize: 13, marginTop: 4 }}>{group.label}</Text>
                {group.people.map(person => (
                  <CheckRow key={person.id} label={person.name} detail={`${person.direction === "reach_out" ? "Reach out" : "Waiting on"}${person.topic ? ` · ${person.topic}` : ""}`}
                    done={person.done} onPress={() => run({ action: "complete_person", id: person.id, date: today })} />
                ))}
              </View>
            ))}
          </Section>
        )}
        </>}
    </Screen>
  );
}

const s = StyleSheet.create({
  cardHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 2 }
});
