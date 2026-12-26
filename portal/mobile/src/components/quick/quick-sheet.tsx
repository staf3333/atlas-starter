import { router, type Href } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { activeBranches, localDateKey } from "atlas-life/analytics";
import { Text, TextInput } from "@/components/text";
import { Button, Chip, Eyebrow, Notice } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import { newId } from "@/lib/ids";
import { newTask } from "@/lib/life-lists";
import { usePrivacy } from "@/lib/privacy";
import { ADD_TASK_ID, TIMER_ID, mobileJumpItems, searchJump, type QuickJumpItem } from "@/lib/quick-jump";
import { useFocusStore, useLifeStore } from "@/stores";
import { radius, space, useLifeColor, usePreference, useTheme } from "@/theme";

/** Search destinations and run actions from anywhere; "Add a task" opens a small capture form in the same sheet. */
export function QuickSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const t = useTheme();
  const tint = useLifeColor();
  const { view, act } = useLifeStore();
  const { timer } = useFocusStore();
  const { toggle: togglePrivacy } = usePrivacy();
  const { setPreference } = usePreference();
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"search" | "add">("search");
  const [title, setTitle] = useState("");
  const [branchId, setBranchId] = useState<string | null>(null);
  const [dueToday, setDueToday] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (!visible) { setQuery(""); setMode("search"); setTitle(""); setError(null); } }, [visible]);

  const branches = view ? activeBranches(view) : [];
  const status = timer.snap?.status === "running" ? "running" : timer.snap?.status === "paused" ? "paused" : "idle";
  const items = useMemo(() => mobileJumpItems(branches, status), [branches, status]);
  const results = useMemo(() => searchJump(items, query), [items, query]);
  const groups = (["Actions", "Portals", "Branches"] as const).map(group => ({ group, rows: results.filter(item => item.group === group) })).filter(entry => entry.rows.length > 0);

  const run = (item: QuickJumpItem) => {
    haptic.tick();
    if (item.id === ADD_TASK_ID) return setMode("add");
    if (item.id === TIMER_ID) { onClose(); void timer.toggle(); return; }
    if (item.action === "toggle_privacy") { onClose(); return togglePrivacy(); }
    if (item.action === "toggle_theme") { onClose(); return setPreference(t.scheme === "dark" ? "light" : "dark"); }
    if (item.href) { onClose(); router.navigate(item.href as Href); }
  };

  const chosen = branchId ?? branches[0]?.id ?? null;
  const save = async () => {
    const task = newTask({ id: newId("task"), branchId: chosen ?? "", title, milestone: false, dueToday, today: localDateKey(), nowIso: new Date().toISOString() });
    if (!task) return;
    const failure = await act({ action: "upsert_task", task });
    if (failure) { setError(failure); haptic.warning(); return; }
    haptic.success();
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: t.canvas }}>
        <View style={s.head}>
          <Text style={{ color: t.ink, fontSize: 20, fontWeight: "700", letterSpacing: -0.4, flex: 1 }}>{mode === "add" ? "Add a task" : "Search"}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={mode === "add" ? () => setMode("search") : onClose} hitSlop={8} style={s.close}>
            <Text style={{ color: t.accent, fontSize: 16, fontWeight: "600" }}>{mode === "add" ? "Back" : "Done"}</Text>
          </Pressable>
        </View>

        {mode === "search" ? <>
          <View style={{ paddingHorizontal: space.lg }}>
            <TextInput value={query} onChangeText={setQuery} placeholder="Jump to a screen, branch or action" autoFocus autoCapitalize="none" autoCorrect={false} returnKeyType="go"
              onSubmitEditing={() => results[0] && run(results[0])} clearButtonMode="while-editing"
              style={[s.input, { color: t.ink, borderColor: t.borderStrong, backgroundColor: t.surfaceInput }]} />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.lg, gap: space.lg }}>
            {groups.length === 0 && <Text style={{ color: t.inkMuted, fontSize: 15 }}>Nothing matches “{query}”.</Text>}
            {groups.map(({ group, rows }) => (
              <View key={group} style={{ gap: 2 }}>
                <Eyebrow>{group}</Eyebrow>
                {rows.map(item => (
                  <Pressable key={item.id} accessibilityRole="button" onPress={() => run(item)} style={({ pressed }) => [s.row, { borderBottomColor: t.border, backgroundColor: pressed ? t.surfaceHover : "transparent" }]}>
                    {item.color ? <View style={[s.dot, { backgroundColor: tint(item.color) }]} /> : null}
                    <Text style={{ color: t.ink, fontSize: 16, flex: 1 }}>{item.label}</Text>
                    {item.meta ? <Text mono style={{ color: t.inkMuted, fontSize: 11 }}>{item.meta}</Text> : null}
                  </Pressable>
                ))}
              </View>
            ))}
          </ScrollView>
        </> : (
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.lg, gap: space.md }}>
            {!view && <Notice tone="bad">Life isn't loaded yet. Try again in a moment.</Notice>}
            <TextInput value={title} onChangeText={setTitle} placeholder="What needs doing?" autoFocus maxLength={160} returnKeyType="done" onSubmitEditing={save}
              style={[s.input, { color: t.ink, borderColor: t.borderStrong, backgroundColor: t.surfaceInput }]} />
            <Eyebrow>Branch</Eyebrow>
            <View style={s.chips}>{branches.map(branch => <Chip key={branch.id} label={branch.name} selected={branch.id === chosen} color={tint(branch.color)} onPress={() => setBranchId(branch.id)} />)}</View>
            <View style={s.chips}><Chip label="Due today" selected={dueToday} onPress={() => setDueToday(value => !value)} /></View>
            {error && <Notice tone="bad">{error}</Notice>}
            <Button label="Add task" onPress={save} disabled={!title.trim() || !chosen} />
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", padding: space.lg, paddingBottom: space.md },
  close: { minHeight: 44, minWidth: 44, alignItems: "flex-end", justifyContent: "center" },
  input: { minHeight: 48, borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: 12, fontSize: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth },
  dot: { width: 10, height: 10, borderRadius: 2 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 }
});
