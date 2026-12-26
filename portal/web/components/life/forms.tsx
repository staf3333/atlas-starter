"use client";

import React, { useState } from "react";
import type { LifeBranch, LifeColor, LifePerson, LifeRoot, PersonDirection, RootCadence } from "../../lib/life/types";
import { DEFAULT_ROOT_RULES, cssColor } from "../../lib/life/types";
import { addDays } from "../../lib/life/analytics";
import { ColorPicker, ConfirmButton, Pills } from "./ui";
import { newId } from "./use-life-state";

/*
 * Forms copy their record once when they open and keep it in local state, so a background sync
 * never rewrites a field mid-edit. Saving lays the edited fields over the latest record.
 */

function FormActions({ saveLabel, onCancel, children }: { saveLabel: string; onCancel: () => void; children?: React.ReactNode }) {
  return <div className="lf-form-actions">
    <button type="submit" className="lf-btn primary">{saveLabel}</button>
    <button type="button" className="lf-btn quiet" onClick={onCancel}>Cancel</button>
    {children && <span className="lf-form-extra">{children}</span>}
  </div>;
}

export function RootForm({ root, branches, color, onSave, onDelete, onCancel }: {
  root: LifeRoot | null; branches: LifeBranch[]; color: LifeColor;
  onSave: (root: LifeRoot) => boolean; onDelete?: () => void; onCancel: () => void;
}) {
  const [form, setForm] = useState<LifeRoot>(() => root ?? {
    id: newId("root"), name: "", rule: "", cadence: "daily", target_per_week: 5, feeds_branch_ids: "all", color
  });
  const set = (change: Partial<LifeRoot>) => setForm(current => ({ ...current, ...change }));
  const feeds = form.feeds_branch_ids;
  return <form className="lf-form" onKeyDown={event => { if (event.key === "Escape") onCancel(); }} onSubmit={event => {
    event.preventDefault();
    if (onSave({ ...root, ...form, name: form.name.trim(), rule: form.rule.trim() })) onCancel();
  }}>
    <div className="lf-fields">
      <label className="lf-field wide"><span>Name</span>
        <input required autoFocus maxLength={40} value={form.name} onChange={event => set({ name: event.target.value })} />
      </label>
      <label className="lf-field"><span>Cadence</span>
        <select value={form.cadence} onChange={event => {
          const cadence = event.target.value as RootCadence;
          set({ cadence, target_per_week: cadence === "weekly" ? 1 : Math.max(form.target_per_week, 3) });
        }}>
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
        </select>
      </label>
      <label className="lf-field"><span>Times per week</span>
        <select value={form.target_per_week} onChange={event => set({ target_per_week: Number(event.target.value) })}>
          {[1, 2, 3, 4, 5, 6, 7].map(count => <option key={count} value={count}>{count}</option>)}
        </select>
      </label>
      <label className="lf-field full"><span>What counts as watered?</span>
        <input maxLength={120} value={form.rule}
          placeholder={DEFAULT_ROOT_RULES[form.id] ?? "e.g. 7h+ sleep, 30m movement, or 1 deep session"}
          onChange={event => set({ rule: event.target.value })} />
      </label>
    </div>
    <fieldset className="lf-checks">
      <legend>Feeds</legend>
      <label><input type="checkbox" checked={feeds === "all"}
        onChange={event => set({ feeds_branch_ids: event.target.checked ? "all" : branches.map(branch => branch.id) })} />All branches</label>
      {feeds !== "all" && branches.map(branch => <label key={branch.id}>
        <input type="checkbox" checked={feeds.includes(branch.id)} onChange={event => set({
          feeds_branch_ids: event.target.checked ? [...feeds, branch.id] : feeds.filter(id => id !== branch.id)
        })} />
        <span className="lf-dot" style={{ background: cssColor(branch.color) }} aria-hidden="true" />{branch.name}
      </label>)}
    </fieldset>
    <ColorPicker value={form.color} onChange={next => set({ color: next })} name={`color-${form.id}`} />
    <FormActions saveLabel={root ? "Save root" : "Add root"} onCancel={onCancel}>
      {root && onDelete && <ConfirmButton className="lf-btn quiet" label="Delete" confirm="Delete root and its waterings" onConfirm={onDelete} />}
    </FormActions>
  </form>;
}

export function BranchForm({ branch, color, onSave, onArchive, onDelete, onCancel }: {
  branch: LifeBranch | null; color: LifeColor;
  onSave: (branch: LifeBranch) => boolean; onArchive?: () => void; onDelete?: () => void; onCancel: () => void;
}) {
  const [form, setForm] = useState(() => ({
    name: branch?.name ?? "", color: branch?.color ?? color,
    portal_href: branch?.portal_href ?? "", notes: branch?.notes ?? ""
  }));
  const [id] = useState(() => branch?.id ?? newId("branch"));
  const set = (change: Partial<typeof form>) => setForm(current => ({ ...current, ...change }));
  return <form className="lf-form" onKeyDown={event => { if (event.key === "Escape") onCancel(); }} onSubmit={event => {
    event.preventDefault();
    const base: LifeBranch = branch ?? { id, name: "", color, portal_href: null, last_touched: null, notes: "", archived: false };
    if (onSave({ ...base, name: form.name.trim(), color: form.color, notes: form.notes.trim(),
      portal_href: form.portal_href.trim() || null })) onCancel();
  }}>
    <div className="lf-fields">
      <label className="lf-field wide"><span>Name</span>
        <input required autoFocus maxLength={40} value={form.name} onChange={event => set({ name: event.target.value })} />
      </label>
      <label className="lf-field wide"><span>Link (optional)</span>
        <input maxLength={200} placeholder="/finance or https://…" value={form.portal_href} inputMode="url" autoCapitalize="none"
          onChange={event => set({ portal_href: event.target.value })} />
      </label>
      <label className="lf-field full"><span>Notes (optional)</span>
        <textarea rows={3} maxLength={2000} value={form.notes} onChange={event => set({ notes: event.target.value })} />
      </label>
    </div>
    <ColorPicker value={form.color} onChange={next => set({ color: next })} name={`color-${id}`} />
    <FormActions saveLabel={branch ? "Save branch" : "Add branch"} onCancel={onCancel}>
      {branch && onArchive && <button type="button" className="lf-btn quiet" onClick={onArchive}>{branch.archived ? "Restore" : "Archive"}</button>}
      {branch && onDelete && <ConfirmButton className="lf-btn quiet" label="Delete" confirm="Delete branch and its tasks" onConfirm={onDelete} />}
    </FormActions>
  </form>;
}

export function PersonForm({ person, branches, today, onSave, onCancel }: {
  person: LifePerson | null; branches: LifeBranch[]; today: string;
  onSave: (person: LifePerson) => boolean; onCancel: () => void;
}) {
  const [form, setForm] = useState<LifePerson>(() => person ?? {
    id: newId("person"), name: "", direction: "reach_out", branch_id: null, topic: "",
    follow_up_date: addDays(today, 3), done: false, completed_date: null
  });
  const set = (change: Partial<LifePerson>) => setForm(current => ({ ...current, ...change }));
  return <form className="lf-form" onKeyDown={event => { if (event.key === "Escape") onCancel(); }} onSubmit={event => {
    event.preventDefault();
    const done = person ? { done: person.done, completed_date: person.completed_date } : {};
    if (onSave({ ...form, ...done, name: form.name.trim(), topic: form.topic.trim() })) onCancel();
  }}>
    <Pills<PersonDirection> label="Direction" value={form.direction} onChange={direction => set({ direction })}
      options={[["reach_out", "Reach out"], ["waiting_on", "Waiting on"]]} />
    <div className="lf-fields">
      <label className="lf-field"><span>Name</span>
        <input required autoFocus maxLength={80} value={form.name} autoComplete="off" onChange={event => set({ name: event.target.value })} />
      </label>
      <label className="lf-field"><span>Branch</span>
        <select value={form.branch_id ?? ""} onChange={event => set({ branch_id: event.target.value || null })}>
          <option value="">No branch</option>
          {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
        </select>
      </label>
      <label className="lf-field"><span>Follow up</span>
        <input type="date" required value={form.follow_up_date} onChange={event => set({ follow_up_date: event.target.value })} />
      </label>
      <label className="lf-field full"><span>Topic</span>
        <input maxLength={200} value={form.topic} onChange={event => set({ topic: event.target.value })} />
      </label>
    </div>
    <FormActions saveLabel={person ? "Save" : "Add person"} onCancel={onCancel} />
  </form>;
}
