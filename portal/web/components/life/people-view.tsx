"use client";

import React, { useState } from "react";
import {
  activeBranches, daysBetween, flipped, peopleGroups, shortDate, snoozed, weekdayDate, type PeopleFilter
} from "../../lib/life/analytics";
import type { LifeBranch, LifePerson } from "../../lib/life/types";
import { PersonForm } from "./forms";
import { Dot, Icon, IconButton, Pills, type LifeViewProps } from "./ui";

export function dueLabel(day: string, today: string): string {
  const ahead = daysBetween(today, day);
  if (ahead < 0) return `${-ahead}d overdue`;
  if (ahead === 0) return "Today";
  if (ahead === 1) return "Tomorrow";
  return ahead <= 7 ? weekdayDate(day) : shortDate(day);
}

export function PersonRow({ person, branch, view, onEdit }: {
  person: LifePerson; branch: LifeBranch | undefined; view: LifeViewProps; onEdit?: () => void;
}) {
  const { today, act, notify } = view;
  const save = (next: LifePerson) => act({ action: "upsert_person", person: next });
  const change = (next: LifePerson, text: string) => { if (save(next)) notify(text, () => save(person)); };
  const late = !person.done && person.follow_up_date < today;
  return <li className={`lf-person${person.done ? " done" : ""}`}>
    <label className="lf-check">
      <input type="checkbox" checked={person.done} aria-label={`${person.done ? "Reopen" : "Done"}: ${person.name}`}
        onChange={() => change({ ...person, done: !person.done, completed_date: person.done ? null : today },
          person.done ? `${person.name} reopened` : `${person.name} done`)} />
      <span aria-hidden="true"><Icon name="check" /></span>
    </label>
    <div className="lf-person-main">
      <strong>{person.name}</strong>
      {person.topic && <span>{person.topic}</span>}
      <small>
        <span className={`lf-direction ${person.direction}`}>{person.direction === "reach_out" ? "Reach out" : "Waiting on"}</span>
        {branch && <span className="lf-person-branch"><Dot color={branch.color} />{branch.name}</span>}
      </small>
    </div>
    <span className={`lf-due${late ? " late" : ""}`}>
      {person.done && person.completed_date ? `Done ${shortDate(person.completed_date)}` : dueLabel(person.follow_up_date, today)}
    </span>
    <span className="lf-person-actions">
      {!person.done && <>
        <button type="button" className="lf-btn small" aria-label={`Snooze ${person.name} 3 days`}
          onClick={() => change(snoozed(person, 3, today), `${person.name} snoozed 3 days`)}>+3d</button>
        <button type="button" className="lf-btn small" aria-label={`Snooze ${person.name} 7 days`}
          onClick={() => change(snoozed(person, 7, today), `${person.name} snoozed 7 days`)}>+7d</button>
        {onEdit && <IconButton icon="flip" onClick={() => change(flipped(person), person.direction === "reach_out" ? `Now waiting on ${person.name}` : `Now reach out to ${person.name}`)}
          label={person.direction === "reach_out" ? `Flip to waiting on ${person.name}` : `Flip to reach out to ${person.name}`} />}
      </>}
      {onEdit && <IconButton icon="edit" label={`Edit ${person.name}`} onClick={onEdit} />}
      {onEdit && <IconButton icon="close" label={`Delete ${person.name}`} onClick={() => {
        if (act({ action: "delete_person", id: person.id })) notify(`${person.name} deleted`, () => save(person));
      }} />}
    </span>
  </li>;
}

const FILTERS = [["all", "All"], ["reach_out", "Reach out"], ["waiting_on", "Waiting on"]] as const;

export function PeopleView(view: LifeViewProps) {
  const { data, today, act } = view;
  const [filter, setFilter] = useState<PeopleFilter>("all");
  const [showDone, setShowDone] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const branches = activeBranches(data);
  const groups = peopleGroups(data.people, filter, today).filter(group => group.people.length > 0);
  const done = data.people.filter(person => person.done && (filter === "all" || person.direction === filter))
    .sort((a, b) => (b.completed_date ?? "").localeCompare(a.completed_date ?? ""));
  const row = (person: LifePerson) => editing === person.id
    ? <li key={person.id} className="lf-person editing"><PersonForm person={person} branches={branches} today={today}
      onSave={next => act({ action: "upsert_person", person: next })} onCancel={() => setEditing(null)} /></li>
    : <PersonRow key={person.id} person={person} view={view} onEdit={() => setEditing(person.id)}
      branch={data.branches.find(branch => branch.id === person.branch_id)} />;
  return <div className="lf-stack lf-narrow">
    <div className="lf-section-head">
      <h2>People</h2>
      <button type="button" className="lf-btn primary" onClick={() => setAdding(true)}><Icon name="plus" />Add person</button>
    </div>
    <div className="lf-toolbar">
      <Pills<PeopleFilter> label="Filter people" value={filter} options={FILTERS} onChange={setFilter} />
      <label className="lf-switch"><input type="checkbox" checked={showDone} onChange={event => setShowDone(event.target.checked)} />Show completed</label>
    </div>
    {adding && <div className="lf-panel"><PersonForm person={null} branches={branches} today={today}
      onSave={person => act({ action: "upsert_person", person })} onCancel={() => setAdding(false)} /></div>}
    {groups.length === 0 && !adding && <p className="lf-empty">
      {filter === "waiting_on" ? "You are not waiting on anyone." : filter === "reach_out" ? "No one to reach out to."
        : "No follow-ups. Add someone to reach out to, or someone you are waiting on."}
    </p>}
    {groups.map(group => <section key={group.key} className={`lf-group ${group.key}`} aria-label={group.label}>
      <h3>{group.label}<span className="lf-num">{group.people.length}</span></h3>
      <ul className="lf-people">{group.people.map(row)}</ul>
    </section>)}
    {showDone && <section className="lf-group" aria-label="Completed">
      <h3>Completed<span className="lf-num">{done.length}</span></h3>
      {done.length === 0 ? <p className="lf-empty">Nothing completed yet.</p> : <ul className="lf-people">{done.slice(0, 100).map(row)}</ul>}
    </section>}
  </div>;
}
