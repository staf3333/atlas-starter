import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { activeBranches, buildRootToggleAction, feedsBranch, nextAction, openTasks, rootStatuses, type RootStatus } from "atlas-life/analytics";
import { rootRule, type LifeAction, type LifeBranch, type LifeData, type LifeFocusSummary, type LifeTask } from "atlas-life/types";
import { Text, TextInput } from "@/components/text";
import { Button, Card, CheckRow, Chip, Notice, Section } from "@/components/ui";
import { newId } from "@/lib/ids";
import { branchHeader, COMPLETED_PAGE, completedFor, completeTask, newTask, pinToToday, reopenTask, taskTags } from "@/lib/life-lists";
import { radius, space, useLifeColor, useTheme } from "@/theme";

type Say = (message: string | null, tone?: "warning" | "bad") => void;
type Props = { data: LifeData; focus: LifeFocusSummary | null; today: string; act: (action: LifeAction) => Promise<string | null> };

function RootCard({ status, data, today, act, onMessage }: { status: RootStatus; data: LifeData; today: string; act: Props["act"]; onMessage: Say }) {
  const t = useTheme();
  const tint = useLifeColor();
  const { root } = status;
  const rule = rootRule(root);
  const fed = root.feeds_branch_ids === "all" ? "All branches" : activeBranches(data).filter(branch => feedsBranch(root, branch.id)).map(branch => branch.name).join(", ") || "No branches";
  const plan = buildRootToggleAction(status, today, newId("rootlog"), new Date().toISOString());
  const watered = status.wateredToday || status.autoWateredToday;
  return (
    <Card style={{ gap: 6, padding: space.md, opacity: status.dry ? 0.85 : 1 }}>
      <View style={s.head}>
        <View style={[s.dot, { backgroundColor: tint(root.color) }]} />
        <Text style={{ color: t.ink, fontSize: 16, fontWeight: "600", flex: 1 }}>{root.name}</Text>
        {status.autoSource && <Text mono style={{ color: t.inkMuted, fontSize: 11 }}>Auto · {status.autoSource === "focus" ? "Focus" : "Review"}</Text>}
      </View>
      {rule ? <Text style={{ color: t.inkSecondary, fontSize: 13 }}>{rule}</Text> : null}
      <View style={s.head}>
        <Text mono style={{ color: t.ink, fontSize: 13, fontWeight: "600" }}>{Math.round(status.hydration * 100)}%</Text>
        <Text style={{ color: status.dry ? t.warning : t.inkMuted, fontSize: 13, flex: 1 }} numberOfLines={2}>
          {status.dry ? (status.daysSince === null ? "Not watered yet" : `Dry for ${status.daysSince}d`) : fed}
        </Text>
        <Chip label={status.autoWateredToday ? "Auto-watered" : watered ? "Watered ✓" : "Water today"} selected={watered} color={tint(root.color)}
          disabled={plan === null} onPress={plan ? async () => onMessage(await act(plan.action)) : undefined} />
      </View>
    </Card>
  );
}

function AddTask({ branch, today, act }: { branch: LifeBranch; today: string; act: Props["act"] }) {
  const t = useTheme();
  const [title, setTitle] = useState("");
  const [milestone, setMilestone] = useState(false);
  const [dueToday, setDueToday] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const task = newTask({ id: newId("task"), branchId: branch.id, title, milestone, dueToday, today, nowIso: new Date().toISOString() });
    if (!task) return;
    const result = await act({ action: "upsert_task", task });
    setError(result);
    if (!result) { setTitle(""); setMilestone(false); setDueToday(false); }
  };
  return (
    <View style={{ gap: space.sm, paddingTop: space.sm }}>
      <TextInput value={title} onChangeText={setTitle} placeholder={`Add a task to ${branch.name}`} maxLength={160} returnKeyType="done" onSubmitEditing={submit}
        style={[s.input, { color: t.ink, borderColor: t.borderStrong, backgroundColor: t.surfaceInput }]} />
      {title.trim().length > 0 && (
        <View style={s.chips}>
          <Chip label="★ Milestone" selected={milestone} onPress={() => setMilestone(value => !value)} />
          <Chip label="Due today" selected={dueToday} onPress={() => setDueToday(value => !value)} />
          <Button label="Add" onPress={submit} />
        </View>
      )}
      {error && <Notice tone="bad">{error}</Notice>}
    </View>
  );
}

function BranchSection({ branch, data, focus, today, act, onMessage, startOpen }: Props & { branch: LifeBranch; onMessage: Say; startOpen: boolean }) {
  const t = useTheme();
  const tint = useLifeColor();
  const [open, setOpen] = useState(startOpen);
  const [showDone, setShowDone] = useState(false);
  const [limit, setLimit] = useState(COMPLETED_PAGE);
  const header = branchHeader(data, branch, focus, today);
  const tasks = openTasks(data, branch.id);
  const next = nextAction(data, branch.id);
  const done = completedFor(data, branch.id);
  const run = async (action: LifeAction) => onMessage(await act(action));

  const pin = async (task: LifeTask) => {
    const result = pinToToday(data, task);
    if (!result.action) return onMessage(result.message, "warning");
    const error = await act(result.action);
    onMessage(error ?? result.message, error ? "bad" : "warning");
  };
  const row = (task: LifeTask) => {
    const pinned = !task.done && data.daily_top3.some(item => item.task_id === task.id);
    return (
      <CheckRow key={task.id} label={task.title} done={task.done} tags={taskTags(data, task, today, next?.id === task.id)}
        onPress={() => run(task.done ? reopenTask(task, today) : completeTask(task, today))}
        trailing={task.done ? undefined : (
          <Pressable accessibilityRole="button" accessibilityLabel={`${pinned ? "Unpin from" : "Pin to"} today's Top 3: ${task.title}`} onPress={() => pin(task)} hitSlop={6}
            style={[s.pin, { borderColor: pinned ? t.signalBorder : t.borderStrong, backgroundColor: pinned ? t.signalSoft : "transparent" }]}>
            <Text mono style={{ fontSize: 11, fontWeight: "600", color: pinned ? t.accent : t.inkMuted }}>{pinned ? "Pinned" : "Pin"}</Text>
          </Pressable>
        )} />
    );
  };

  return (
    <Card style={{ gap: 0, padding: 0, overflow: "hidden" }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen(value => !value)} style={[s.branchHead, { borderBottomColor: open ? t.border : "transparent" }]}>
        <View style={[s.dot, { backgroundColor: tint(branch.color) }]} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: t.ink, fontSize: 16, fontWeight: "600" }}>{branch.name}</Text>
          <Text mono style={{ color: header.stale ? t.warning : t.inkMuted, fontSize: 11 }} numberOfLines={1}>
            Touched {header.touched}{header.focusLabel ? ` · ${header.focusLabel}` : ""}
          </Text>
          {!open && header.peek ? <Text style={{ color: t.inkSecondary, fontSize: 13 }} numberOfLines={1}>Next: {header.peek}</Text> : null}
        </View>
        <Text mono style={{ color: t.inkSecondary, fontSize: 13 }}>{header.open}</Text>
        <Text style={{ color: t.inkMuted, fontSize: 18 }}>{open ? "▾" : "▸"}</Text>
      </Pressable>
      {open && (
        <View style={{ padding: space.md }}>
          {tasks.length === 0 && <Text style={{ color: t.inkMuted, fontSize: 14, paddingVertical: space.sm }}>No open tasks.</Text>}
          {tasks.map(row)}
          <AddTask branch={branch} today={today} act={act} />
          {done.length > 0 && (
            <View style={{ marginTop: space.md }}>
              <Chip label={`${showDone ? "Hide" : "Show"} completed · ${done.length}`} onPress={() => setShowDone(value => !value)} />
              {showDone && <View style={{ marginTop: space.sm }}>
                {done.slice(0, limit).map(row)}
                {done.length > limit && <Button variant="secondary" label={`Show ${Math.min(50, done.length - limit)} more`} onPress={() => setLimit(value => value + 50)} />}
              </View>}
            </View>
          )}
        </View>
      )}
    </Card>
  );
}

/** Branches (the tasks) first, then the roots that feed them: the full picture of what feeds what, with tasks to complete, add and pin. Reordering and editing stay in the web app. */
export function BranchesView({ data, focus, today, act }: Props) {
  const t = useTheme();
  const [note, setNote] = useState<{ text: string; tone: "warning" | "bad" } | null>(null);
  const say: Say = (text, tone = "bad") => setNote(text ? { text, tone } : null);
  const statuses = rootStatuses(data, today, focus);
  const branches = activeBranches(data);
  return (
    <View style={{ gap: 20 }}>
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <Section title="Branches" hint={`${branches.length}`}>
        {branches.map((branch, index) => <BranchSection key={branch.id} branch={branch} data={data} focus={focus} today={today} act={act} onMessage={say} startOpen={index === 0} />)}
      </Section>
      <Section title="Roots" hint={`${statuses.filter(status => status.covered).length}/${statuses.length} watered today`}>
        {statuses.length === 0 && <Text style={{ color: t.inkMuted }}>No roots yet. Add the daily and weekly habits in the web app.</Text>}
        {statuses.map(status => <RootCard key={status.root.id} status={status} data={data} today={today} act={act} onMessage={say} />)}
      </Section>
    </View>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 2 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  input: { minHeight: 44, borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: 12, fontSize: 15 },
  branchHead: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, minHeight: 56, borderBottomWidth: 1 },
  pin: { minHeight: 28, paddingHorizontal: 8, borderWidth: 1, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" }
});
