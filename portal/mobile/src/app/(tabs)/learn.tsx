import { useMemo, useState } from "react";
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { pickMealItem } from "atlas-learn/picker";
import { TOPIC_PRESETS, type LearningItem, type LearningPriority } from "atlas-learn/types";
import { Button, Chip, Section } from "@/components/ui";
import { newId } from "@/lib/ids";
import { buildAdd, buildDelete, buildPriority, buildStatus, nextPriority, openableUrl } from "@/lib/learn-engine";
import { useSession } from "@/lib/session";
import { useTheme } from "@/lib/theme";
import { useLearn } from "@/lib/use-learn";

const TIERS: { key: LearningPriority; label: string }[] = [{ key: "now", label: "Now" }, { key: "next", label: "Next" }, { key: "variation", label: "Variation" }];

export default function Learn() {
  const t = useTheme();
  const { signedOut } = useSession();
  const { items, offline, loading, waiting, commit, refresh } = useLearn(signedOut);
  const [pickId, setPickId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [form, setForm] = useState({ url: "", title: "", topic: TOPIC_PRESETS[0] as string, reason: "", priority: "next" as LearningPriority });
  const [message, setMessage] = useState<string | null>(null);

  const queued = useMemo(() => (items ?? []).filter(item => item.status === "queued"), [items]);
  const done = useMemo(() => (items ?? []).filter(item => item.status === "done"), [items]);
  const pick = pickId ? queued.find(item => item.id === pickId) ?? null : null;
  const s = styles(t);

  const shell = (body: React.ReactNode) => <SafeAreaView style={s.screen}><ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">{body}</ScrollView></SafeAreaView>;

  if (!items) {
    return shell(<>
      <Text style={s.title}>Learn</Text>
      {loading ? <ActivityIndicator color={t.accent} /> : <><Text style={{ color: t.error, fontSize: 16 }}>Could not reach the Atlas server.</Text><Button label="Retry" onPress={refresh} /></>}
    </>);
  }

  const open = async (item: LearningItem) => {
    const url = openableUrl(item.url);
    if (!url) return setMessage("That link can't be opened.");
    await Linking.openURL(url).catch(() => setMessage("Could not open the link."));
  };
  const at = () => new Date().toISOString();
  const markDone = (item: LearningItem) => { void commit(buildStatus(item, "done", newId("req"), at())); if (pickId === item.id) setPickId(null); };
  const confirmDelete = (item: LearningItem) =>
    Alert.alert("Delete this link?", item.title, [{ text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive", onPress: () => void commit(buildDelete(item, newId("req"))) }]);

  const submit = async () => {
    const result = buildAdd(form, newId("req"), newId("learn"), at());
    if ("error" in result) return setMessage(result.error);
    setMessage(null);
    await commit(result.op);
    setForm({ ...form, url: "", title: "", reason: "" });
    setAdding(false);
  };

  const row = (item: LearningItem) => (
    <View key={item.id} style={[s.item, { borderBottomColor: t.line }]}>
      <Pressable accessibilityRole="button" onPress={() => setExpanded(expanded === item.id ? null : item.id)} style={s.itemMain}>
        <Text style={{ color: item.status === "done" ? t.muted : t.fg, fontSize: 16 }}>{item.title}</Text>
        <Text style={{ color: t.muted, fontSize: 13 }}>{item.topic} · {item.kind === "youtube" ? "Video" : "Article"}{item.reason ? ` · ${item.reason}` : ""}</Text>
      </Pressable>
      {expanded === item.id && (
        <View style={s.chips}>
          <Chip label="Open" onPress={() => open(item)} />
          {item.status === "queued"
            ? <>
                <Chip label="Done" onPress={() => markDone(item)} />
                <Chip label={`Move to ${nextPriority(item.priority)}`} onPress={() => void commit(buildPriority(item, nextPriority(item.priority), newId("req")))} />
              </>
            : <Chip label="Requeue" onPress={() => void commit(buildStatus(item, "queued", newId("req"), at()))} />}
          <Chip label="Delete" color={t.error} onPress={() => confirmDelete(item)} />
        </View>
      )}
    </View>
  );

  return shell(<>
    <Text style={s.title}>Learn</Text>
    {(offline || waiting > 0) && <Text style={{ color: t.muted, fontSize: 13 }}>{offline ? "Offline. " : ""}{waiting > 0 ? `${waiting} change${waiting === 1 ? "" : "s"} waiting to sync` : "Showing saved data"}</Text>}
    {message && <Text style={{ color: t.error, fontSize: 14 }} accessibilityLiveRegion="polite">{message}</Text>}

    <View style={[s.card, { borderColor: t.line, backgroundColor: t.card }]}>
      <Text style={{ color: t.muted, fontSize: 13, textTransform: "uppercase", letterSpacing: 0.8 }}>Meal pick</Text>
      {pick ? <>
        <Text style={{ color: t.fg, fontSize: 20, fontWeight: "600" }}>{pick.title}</Text>
        <Text style={{ color: t.muted }}>{pick.topic} · {pick.priority}{pick.reason ? ` · ${pick.reason}` : ""}</Text>
        <View style={s.chips}><Chip label="Open" onPress={() => open(pick)} /><Chip label="Done" onPress={() => markDone(pick)} /></View>
      </> : <Text style={{ color: t.muted }}>{queued.length ? "Something quick to learn, weighted toward Now." : "Your queue is empty. Add a link below."}</Text>}
      <Button label={pick ? "Another" : "Pick for me"} disabled={queued.length === 0} onPress={() => setPickId(pickMealItem(queued, { excludeId: pickId })?.id ?? null)} />
    </View>

    <Section title="Add a link">
      {!adding ? <Button label="Add link" onPress={() => setAdding(true)} /> : <>
        <TextInput value={form.url} onChangeText={url => setForm({ ...form, url })} placeholder="https://" placeholderTextColor={t.muted} autoCapitalize="none" autoCorrect={false} keyboardType="url" style={s.input} />
        <TextInput value={form.title} onChangeText={title => setForm({ ...form, title })} placeholder="Title" placeholderTextColor={t.muted} maxLength={200} style={s.input} />
        <TextInput value={form.reason} onChangeText={reason => setForm({ ...form, reason })} placeholder="Why? (optional)" placeholderTextColor={t.muted} maxLength={400} style={s.input} />
        <View style={s.chips}>{TOPIC_PRESETS.map(topic => <Chip key={topic} label={topic} selected={form.topic === topic} onPress={() => setForm({ ...form, topic })} />)}</View>
        <View style={s.chips}>{TIERS.map(tier => <Chip key={tier.key} label={tier.label} selected={form.priority === tier.key} onPress={() => setForm({ ...form, priority: tier.key })} />)}</View>
        <View style={s.chips}><Button label="Save" onPress={submit} /><Chip label="Cancel" onPress={() => { setAdding(false); setMessage(null); }} /></View>
      </>}
    </Section>

    {TIERS.map(tier => {
      const list = queued.filter(item => item.priority === tier.key);
      return list.length === 0 ? null : <Section key={tier.key} title={tier.label} hint={`${list.length}`}>{list.map(row)}</Section>;
    })}

    {done.length > 0 && (
      <Section title="Done" hint={`${done.length}`}>
        <Chip label={showDone ? "Hide" : "Show"} onPress={() => setShowDone(value => !value)} />
        {showDone && done.map(row)}
      </Section>
    )}
  </>);
}

const styles = (t: ReturnType<typeof useTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  content: { padding: 16, gap: 20, paddingBottom: 40 },
  title: { color: t.fg, fontSize: 28, fontWeight: "700" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  input: { minHeight: 48, borderWidth: 1, borderColor: t.line, borderRadius: 12, paddingHorizontal: 12, fontSize: 16, color: t.fg, backgroundColor: t.card },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 16, gap: 10 },
  item: { paddingVertical: 8, gap: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  itemMain: { minHeight: 44, justifyContent: "center", gap: 2 }
});
