import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { activeBranches, buildQuickTask, buildRootToggleAction, localDateKey, parseTop3Scope, resolvedTop3, rootStatuses, todayTasks } from "atlas-life/analytics";
import type { LifeAction, Top3Scope } from "atlas-life/types";
import { Text, TextInput } from "@/components/text";
import { Button, CheckRow, Chip, Notice, Section } from "@/components/ui";
import { newId } from "@/lib/ids";
import { useLifeStore } from "@/stores";
import { useLifeColor, useTheme } from "@/theme";

/**
 * The day's Life actions: Top 3, roots to water, tasks due today and a quick-add bar. It reads the shared Life store, so the
 * same component can sit on Home and in Life and always agree (a change in one shows in the other at once).
 */
export function TodayEssentials() {
  const t = useTheme();
  const tint = useLifeColor();
  const { view, focus, act } = useLifeStore();
  const [scope, setScope] = useState<Top3Scope>(parseTop3Scope(undefined));
  const [title, setTitle] = useState("");
  const [branchId, setBranchId] = useState<string | null>(null);
  const [dueToday, setDueToday] = useState(true);
  const [message, setMessage] = useState<string | null>(null);

  if (!view) return null;
  const run = async (action: LifeAction) => setMessage(await act(action));
  const today = localDateKey();
  const branches = activeBranches(view);
  const chosen = branchId ?? branches[0]?.id ?? null;
  const top3 = resolvedTop3(view, scope);
  const roots = rootStatuses(view, today, focus);
  const due = todayTasks(view, today);

  const addTask = async () => {
    const task = buildQuickTask({ id: newId("task"), title, branchId: chosen ?? "", dueToday, today, nowIso: new Date().toISOString() });
    if (!task) return setMessage("Add a title first.");
    const error = await act({ action: "upsert_task", task });
    setMessage(error);
    if (!error) setTitle("");
  };

  return (
    <View style={{ gap: 20 }}>
      {message && <Notice tone="bad">{message}</Notice>}
      <Section title="Top 3">
        <View style={s.chips}>
          <Chip label="Today" selected={scope === "daily"} onPress={() => setScope("daily")} />
          <Chip label="This week" selected={scope === "weekly"} onPress={() => setScope("weekly")} />
        </View>
        {top3.length === 0 && <Text style={{ color: t.inkMuted }}>Nothing pinned yet. Pin a task from Life → Branches and it shows up here.</Text>}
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
              accent={overdue ? t.negative : tint(branch.color)} done={task.done}
              onPress={() => run({ action: "complete_task", id: task.id, done: true, date: today })} />
          ))}
        </Section>
      )}

      <Section title="Quick task">
        <TextInput value={title} onChangeText={setTitle} placeholder="What needs doing?" returnKeyType="done" onSubmitEditing={addTask} maxLength={200}
          style={[s.input, { color: t.ink, borderColor: t.borderStrong, backgroundColor: t.surfaceInput }]} />
        <View style={s.chips}>
          {branches.map(branch => <Chip key={branch.id} label={branch.name} selected={branch.id === chosen} color={tint(branch.color)} onPress={() => setBranchId(branch.id)} />)}
        </View>
        <View style={s.chips}><Chip label="Due today" selected={dueToday} onPress={() => setDueToday(value => !value)} /></View>
        <Button label="Add task" onPress={addTask} disabled={!title.trim() || !chosen} />
      </Section>
    </View>
  );
}

const s = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 4, paddingHorizontal: 12, fontSize: 16 }
});
