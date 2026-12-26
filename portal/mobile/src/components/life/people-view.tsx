import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { activeBranches, peopleGroups, snoozed, flipped, type PeopleFilter } from "atlas-life/analytics";
import type { LifeAction, LifeData, LifePerson } from "atlas-life/types";
import { Text, TextInput } from "@/components/text";
import { Button, Card, CheckRow, Chip, Eyebrow, Notice, Section } from "@/components/ui";
import { newId } from "@/lib/ids";
import { dueLabel, followUpChoices, newPerson, togglePerson } from "@/lib/life-lists";
import { radius, space, useLifeColor, useTheme } from "@/theme";

type Props = { data: LifeData; today: string; act: (action: LifeAction) => Promise<string | null> };

const FILTERS: [PeopleFilter, string][] = [["all", "All"], ["reach_out", "Reach out"], ["waiting_on", "Waiting on"]];

function AddPerson({ data, today, act, onDone }: Props & { onDone: () => void }) {
  const t = useTheme();
  const tint = useLifeColor();
  const choices = followUpChoices(today);
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [direction, setDirection] = useState<LifePerson["direction"]>("reach_out");
  const [followUp, setFollowUp] = useState(choices[1].date);
  const [branchId, setBranchId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const person = newPerson({ id: newId("person"), name, direction, topic, branchId, followUp });
    if (!person) return;
    const result = await act({ action: "upsert_person", person });
    setError(result);
    if (!result) onDone();
  };
  const input = [s.input, { color: t.ink, borderColor: t.borderStrong, backgroundColor: t.surfaceInput }];
  return (
    <Card style={{ gap: space.md }}>
      <Eyebrow>Add person</Eyebrow>
      <View style={s.chips}>
        <Chip label="Reach out" selected={direction === "reach_out"} onPress={() => setDirection("reach_out")} />
        <Chip label="Waiting on" selected={direction === "waiting_on"} onPress={() => setDirection("waiting_on")} />
      </View>
      <TextInput value={name} onChangeText={setName} placeholder="Name" maxLength={80} style={input} autoFocus />
      <TextInput value={topic} onChangeText={setTopic} placeholder="Topic (optional)" maxLength={200} style={input} />
      <Eyebrow>Follow up</Eyebrow>
      <View style={s.chips}>{choices.map(choice => <Chip key={choice.date} label={choice.label} selected={followUp === choice.date} onPress={() => setFollowUp(choice.date)} />)}</View>
      <Eyebrow>Branch</Eyebrow>
      <View style={s.chips}>
        <Chip label="None" selected={branchId === null} onPress={() => setBranchId(null)} />
        {activeBranches(data).map(branch => <Chip key={branch.id} label={branch.name} selected={branchId === branch.id} color={tint(branch.color)} onPress={() => setBranchId(branch.id)} />)}
      </View>
      {error && <Notice tone="bad">{error}</Notice>}
      <View style={s.chips}>
        <View style={{ flex: 1 }}><Button label="Add person" onPress={save} disabled={!name.trim()} /></View>
        <Button variant="secondary" label="Cancel" onPress={onDone} />
      </View>
    </Card>
  );
}

/** Follow-ups: who to reach out to and who you are waiting on, grouped by how soon. Editing and deleting stay in the web app. */
export function PeopleView({ data, today, act }: Props) {
  const t = useTheme();
  const [filter, setFilter] = useState<PeopleFilter>("all");
  const [showDone, setShowDone] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groups = peopleGroups(data.people, filter, today).filter(group => group.people.length > 0);
  const done = data.people.filter(person => person.done && (filter === "all" || person.direction === filter)).sort((a, b) => (b.completed_date ?? "").localeCompare(a.completed_date ?? ""));
  const save = async (person: LifePerson) => setError(await act({ action: "upsert_person", person }));

  const row = (person: LifePerson) => {
    const branch = data.branches.find(item => item.id === person.branch_id);
    const late = !person.done && person.follow_up_date < today;
    return (
      <View key={person.id}>
        <CheckRow label={person.name} done={person.done} onPress={() => save(togglePerson(person, today))}
          detail={[person.direction === "reach_out" ? "Reach out" : "Waiting on", person.topic, branch?.name].filter(Boolean).join(" · ")}
          trailing={<Text mono style={{ color: late ? t.negative : t.inkSecondary, fontSize: 12, fontWeight: "600" }}>{person.done && person.completed_date ? `Done ${person.completed_date.slice(5)}` : dueLabel(person.follow_up_date, today)}</Text>} />
        {!person.done && (
          <View style={[s.chips, { paddingLeft: 34, paddingVertical: 6 }]}>
            <Chip label="+3d" onPress={() => save(snoozed(person, 3, today))} />
            <Chip label="+7d" onPress={() => save(snoozed(person, 7, today))} />
            <Chip label={person.direction === "reach_out" ? "Now waiting on" : "Now reach out"} onPress={() => save(flipped(person))} />
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={{ gap: space.lg }}>
      <View style={s.chips}>
        {FILTERS.map(([key, label]) => <Chip key={key} label={label} selected={filter === key} onPress={() => setFilter(key)} />)}
      </View>
      {adding ? <AddPerson data={data} today={today} act={act} onDone={() => setAdding(false)} /> : <Button label="Add person" onPress={() => setAdding(true)} />}
      {error && <Notice tone="bad">{error}</Notice>}
      {groups.length === 0 && !adding && (
        <Text style={{ color: t.inkMuted, fontSize: 15 }}>
          {filter === "waiting_on" ? "You are not waiting on anyone." : filter === "reach_out" ? "No one to reach out to." : "No follow-ups. Add someone to reach out to, or someone you are waiting on."}
        </Text>
      )}
      {groups.map(group => (
        <Section key={group.key} title={group.label} hint={`${group.people.length}`}>
          {group.people.map(row)}
        </Section>
      ))}
      {done.length > 0 && (
        <View style={{ gap: space.sm }}>
          <Chip label={`${showDone ? "Hide" : "Show"} completed · ${done.length}`} onPress={() => setShowDone(value => !value)} />
          {showDone && done.slice(0, 50).map(row)}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  input: { minHeight: 44, borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: 12, fontSize: 15 }
});
