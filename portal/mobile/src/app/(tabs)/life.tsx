import { useState } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { activeBranches, buildQuickTask, buildRootToggleAction, lastTouchedLabel, localDateKey, nextAction, openTasks, parseTop3Scope, peopleGroups, resolvedTop3, rootStatuses, todayTasks } from "atlas-life/analytics";
import type { Top3Scope } from "atlas-life/types";
import { Button, CheckRow, Chip, Section } from "@/components/ui";
import { useSession } from "@/lib/session";
import { useTheme, useLifeColor } from "@/lib/theme";
import { newId, useLife } from "@/lib/use-life";

export default function Life() {
  const t = useTheme();
  const tint = useLifeColor();
  const { signedOut } = useSession();
  const { view, focus, offline, loading, waiting, act, refresh } = useLife(signedOut);
  const [scope, setScope] = useState<Top3Scope>(parseTop3Scope(undefined));
  const [title, setTitle] = useState("");
  const [branchId, setBranchId] = useState<string | null>(null);
  const [dueToday, setDueToday] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const run = async (action: Parameters<typeof act>[0]) => setMessage(await act(action));

  if (!view) {
    return (
      <SafeAreaView style={[s.screen, { backgroundColor: t.bg }]}>
        <View style={s.content}>
          <Text style={[s.title, { color: t.fg }]}>Life</Text>
          {loading ? <ActivityIndicator color={t.accent} /> : <>
            <Text style={{ color: t.error, fontSize: 16 }}>Could not reach the Atlas server.</Text>
            <Button label="Retry" onPress={refresh} />
          </>}
        </View>
      </SafeAreaView>
    );
  }

  const today = localDateKey();
  const branches = activeBranches(view);
  const chosen = branchId ?? branches[0]?.id ?? null;
  const top3 = resolvedTop3(view, scope);
  const roots = rootStatuses(view, today, focus);
  const due = todayTasks(view, today);
  const people = peopleGroups(view.people, "all", today).slice(0, 3).filter(group => group.people.length > 0);

  const addTask = async () => {
    const task = buildQuickTask({ id: newId("task"), title, branchId: chosen ?? "", dueToday, today, nowIso: new Date().toISOString() });
    if (!task) return setMessage("Add a title first.");
    const error = await act({ action: "upsert_task", task });
    setMessage(error);
    if (!error) setTitle("");
  };

  return (
    <SafeAreaView style={[s.screen, { backgroundColor: t.bg }]}>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={t.accent} onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false); }} />}>
        <Text style={[s.title, { color: t.fg }]}>Life</Text>
        {(offline || waiting > 0) && (
          <Text style={{ color: t.muted, fontSize: 13 }}>
            {offline ? "Offline. " : ""}{waiting > 0 ? `${waiting} change${waiting === 1 ? "" : "s"} waiting to sync` : "Showing saved data"}
          </Text>
        )}
        {message && <Text style={{ color: t.error, fontSize: 14 }} accessibilityLiveRegion="polite">{message}</Text>}

        <Section title="Top 3">
          <View style={s.chips}>
            <Chip label="Today" selected={scope === "daily"} onPress={() => setScope("daily")} />
            <Chip label="This week" selected={scope === "weekly"} onPress={() => setScope("weekly")} />
          </View>
          {top3.length === 0 && <Text style={{ color: t.muted }}>Nothing pinned. Pin tasks from the web app.</Text>}
          {top3.map(item => (
            <CheckRow key={item.task_id} label={item.task.title} detail={item.branch?.name} accent={item.branch ? tint(item.branch.color) : undefined}
              done={item.task.done} onPress={() => run({ action: "toggle_top3", id: item.task_id, done: !item.task.done, date: today })} />
          ))}
        </Section>

        <Section title="Roots" hint="tap to water">
          <View style={s.chips}>
            {roots.map(status => {
              const plan = buildRootToggleAction(status, today, newId("rootlog"), new Date().toISOString());
              const watered = status.wateredToday || status.autoWateredToday;
              return (
                <Chip key={status.root.id} label={`${watered ? "✓ " : ""}${status.root.name}`} selected={watered} color={tint(status.root.color)}
                  disabled={plan === null} onPress={plan ? () => run(plan.action) : undefined} />
              );
            })}
          </View>
        </Section>

        {due.length > 0 && (
          <Section title="Due today" hint={`${due.length}`}>
            {due.map(({ task, branch, overdue }) => (
              <CheckRow key={task.id} label={task.title} detail={overdue ? `Overdue · ${branch.name}` : branch.name}
                accent={overdue ? t.error : tint(branch.color)} done={task.done}
                onPress={() => run({ action: "complete_task", id: task.id, done: true, date: today })} />
            ))}
          </Section>
        )}

        <Section title="Quick task">
          <TextInput value={title} onChangeText={setTitle} placeholder="What needs doing?" placeholderTextColor={t.muted}
            returnKeyType="done" onSubmitEditing={addTask} maxLength={200}
            style={[s.input, { color: t.fg, borderColor: t.line, backgroundColor: t.card }]} />
          <View style={s.chips}>
            {branches.map(branch => (
              <Chip key={branch.id} label={branch.name} selected={branch.id === chosen} color={tint(branch.color)} onPress={() => setBranchId(branch.id)} />
            ))}
          </View>
          <View style={s.chips}>
            <Chip label="Due today" selected={dueToday} onPress={() => setDueToday(value => !value)} />
          </View>
          <Button label="Add task" onPress={addTask} disabled={!title.trim() || !chosen} />
        </Section>

        <Section title="Branches">
          {branches.map(branch => {
            const next = nextAction(view, branch.id);
            return (
              <View key={branch.id} style={[s.card, { borderColor: t.line, backgroundColor: t.card }]}>
                <View style={s.cardHead}>
                  <View style={[s.dot, { backgroundColor: tint(branch.color) }]} />
                  <Text style={{ color: t.fg, fontSize: 16, fontWeight: "600", flex: 1 }}>{branch.name}</Text>
                  <Text style={{ color: t.muted, fontSize: 13 }}>{openTasks(view, branch.id).length} open · {lastTouchedLabel(branch.last_touched, today)}</Text>
                </View>
                {next
                  ? <CheckRow label={next.title} detail="Next action" done={next.done} onPress={() => run({ action: "complete_task", id: next.id, done: true, date: today })} />
                  : <Text style={{ color: t.muted }}>No open tasks.</Text>}
              </View>
            );
          })}
        </Section>

        {people.length > 0 && (
          <Section title="People">
            {people.map(group => (
              <View key={group.key}>
                <Text style={{ color: group.key === "overdue" ? t.error : t.muted, fontSize: 13, marginTop: 4 }}>{group.label}</Text>
                {group.people.map(person => (
                  <CheckRow key={person.id} label={person.name} detail={`${person.direction === "reach_out" ? "Reach out" : "Waiting on"}${person.topic ? ` · ${person.topic}` : ""}`}
                    done={person.done} onPress={() => run({ action: "complete_person", id: person.id, date: today })} />
                ))}
              </View>
            ))}
          </Section>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: 16, gap: 20, paddingBottom: 40 },
  title: { fontSize: 28, fontWeight: "700" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, fontSize: 16 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 12, gap: 4 },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5 }
});
