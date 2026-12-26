"use client";

import React, { useState } from "react";
import { activeBranches } from "../../lib/life/analytics";
import { sampleYear } from "../../lib/life/demo";
import { MAX_ACTIVE_BRANCHES, MAX_ROOTS, SAMPLE_PREFIX, rootRule, type LifeBranch, type TreeViewKind } from "../../lib/life/types";
import { reorderActive, unusedColor } from "./branches-view";
import { BranchForm, RootForm } from "./forms";
import { ConfirmButton, Dot, Grip, Icon, IconButton, Pills, useReorder, type LifeViewProps } from "./ui";

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ManageBranches({ data, act, notify }: LifeViewProps) {
  const [open, setOpen] = useState<string | null>(null);
  const active = activeBranches(data);
  const archived = data.branches.filter(branch => branch.archived);
  const reorder = useReorder("settings-branches", active.map(branch => branch.id),
    ids => act({ action: "reorder_branches", ids: reorderActive(data, ids) }));
  const row = (branch: LifeBranch) => <li key={branch.id} className="lf-manage-row" {...(branch.archived ? {} : reorder.row(branch.id))}>
    <div>
      {!branch.archived && <Grip {...reorder.handle(branch.id)} />}
      <Dot color={branch.color} />
      <strong>{branch.name}</strong>
      {branch.portal_href && <small>{branch.portal_href}</small>}
      <span className="lf-moves">
        <IconButton icon="edit" label={`Edit ${branch.name}`} pressed={open === branch.id} onClick={() => setOpen(open === branch.id ? null : branch.id)} />
        {!branch.archived && <>
          <IconButton icon="up" label={`Move ${branch.name} up`} off={reorder.first(branch.id)} onClick={() => reorder.step(branch.id, -1)} />
          <IconButton icon="down" label={`Move ${branch.name} down`} off={reorder.last(branch.id)} onClick={() => reorder.step(branch.id, 1)} />
        </>}
      </span>
    </div>
    {open === branch.id && <BranchForm branch={branch} color={branch.color}
      onSave={next => act({ action: "upsert_branch", branch: next })}
      onArchive={() => {
        if (!act({ action: "upsert_branch", branch: { ...branch, archived: !branch.archived } })) return;
        setOpen(null);
        notify(branch.archived ? `${branch.name} restored` : `${branch.name} archived`, () => act({ action: "upsert_branch", branch }));
      }}
      onDelete={() => { if (act({ action: "delete_branch", id: branch.id })) setOpen(null); }}
      onCancel={() => setOpen(null)} />}
  </li>;
  return <section className="lf-card" aria-labelledby="lf-manage-branches">
    <div className="lf-section-head">
      <h3 id="lf-manage-branches">Branches</h3>
      <span className="lf-head-actions"><span className="lf-count">{active.length} of {MAX_ACTIVE_BRANCHES}</span>
        <button type="button" className="lf-btn" disabled={active.length >= MAX_ACTIVE_BRANCHES} onClick={() => setOpen("new")}><Icon name="plus" />Branch</button></span>
    </div>
    {open === "new" && <BranchForm branch={null} color={unusedColor(active.map(branch => branch.color))}
      onSave={branch => act({ action: "upsert_branch", branch })} onCancel={() => setOpen(null)} />}
    <ul className="lf-manage">{active.map(row)}</ul>
    {archived.length > 0 && <><h4>Archived</h4><ul className="lf-manage">{archived.map(row)}</ul></>}
  </section>;
}

function ManageRoots({ data, act }: LifeViewProps) {
  const [open, setOpen] = useState<string | null>(null);
  const branches = activeBranches(data);
  const reorder = useReorder("settings-roots", data.roots.map(root => root.id), ids => act({ action: "reorder_roots", ids }));
  return <section className="lf-card" aria-labelledby="lf-manage-roots">
    <div className="lf-section-head">
      <h3 id="lf-manage-roots">Roots</h3>
      <span className="lf-head-actions"><span className="lf-count">{data.roots.length} of {MAX_ROOTS}</span>
        <button type="button" className="lf-btn" disabled={data.roots.length >= MAX_ROOTS} onClick={() => setOpen("new")}><Icon name="plus" />Root</button></span>
    </div>
    {open === "new" && <RootForm root={null} branches={branches} color={unusedColor(data.roots.map(root => root.color))}
      onSave={root => act({ action: "upsert_root", root })} onCancel={() => setOpen(null)} />}
    <ul className="lf-manage">{data.roots.map(root => <li key={root.id} className="lf-manage-row" {...reorder.row(root.id)}>
      <div>
        <Grip {...reorder.handle(root.id)} />
        <Dot color={root.color} />
        <strong>{root.name}</strong>
        <small>{rootRule(root) ? `${rootRule(root)} · ` : ""}{root.target_per_week}x a week, feeds {root.feeds_branch_ids === "all" ? "all" : root.feeds_branch_ids.length}</small>
        <span className="lf-moves">
          <IconButton icon="edit" label={`Edit ${root.name}`} pressed={open === root.id} onClick={() => setOpen(open === root.id ? null : root.id)} />
          <IconButton icon="up" label={`Move ${root.name} up`} off={reorder.first(root.id)} onClick={() => reorder.step(root.id, -1)} />
          <IconButton icon="down" label={`Move ${root.name} down`} off={reorder.last(root.id)} onClick={() => reorder.step(root.id, 1)} />
        </span>
      </div>
      {open === root.id && <RootForm root={root} branches={branches} color={root.color}
        onSave={next => act({ action: "upsert_root", root: next })}
        onDelete={() => { if (act({ action: "delete_root", id: root.id })) setOpen(null); }}
        onCancel={() => setOpen(null)} />}
    </li>)}</ul>
  </section>;
}

export function SettingsView(view: LifeViewProps) {
  const { data, today, act, notify } = view;
  const { settings } = data;
  const year = Number(today.slice(0, 4));
  const slate = Math.max(2027, year);
  const years = [...new Set([year - 1, year, year + 1, slate, settings.active_year])].sort();
  const hasSample = [data.tasks, data.root_logs, data.people, data.reviews]
    .some(rows => rows.some(row => row.id.startsWith(SAMPLE_PREFIX)))
    || data.top3.some(item => item.task_id.startsWith(SAMPLE_PREFIX))
    || data.daily_top3.some(item => item.task_id.startsWith(SAMPLE_PREFIX));
  const save = (change: Partial<typeof settings>) => act({ action: "update_settings", settings: { ...settings, ...change } });
  return <div className="lf-stack lf-narrow">
    <div className="lf-section-head"><h2>Settings</h2></div>
    <section className="lf-card" aria-labelledby="lf-settings-view">
      <h3 id="lf-settings-view">Tree and Home</h3>
      <div className="lf-setting"><span>Default tree view</span>
        <Pills<TreeViewKind> label="Default tree view" value={settings.default_tree_view} onChange={value => save({ default_tree_view: value })}
          options={[["elevation", "Elevation"], ["year_rings", "Year Rings"]]} /></div>
      <label className="lf-setting"><span>Active year</span>
        <select value={settings.active_year} onChange={event => save({ active_year: Number(event.target.value) })}>
          {years.map(option => <option key={option} value={option}>{option}</option>)}
        </select></label>
      <label className="lf-setting"><span>Show next actions on Home</span>
        <input type="checkbox" checked={settings.show_on_home} onChange={event => save({ show_on_home: event.target.checked })} /></label>
    </section>
    <ManageBranches {...view} />
    <ManageRoots {...view} />
    <section className="lf-card" aria-labelledby="lf-settings-data">
      <h3 id="lf-settings-data">Data</h3>
      <div className="lf-setting"><span>Export<small>Everything in Life as one JSON file.</small></span>
        <button type="button" className="lf-btn" onClick={() => downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), `atlas-life-${today}.json`)}>Export JSON</button></div>
      <div className="lf-setting"><span>Sample data<small>Adds a made-up {year} to your saved data so every tab has something in it. Remove it any time.</small></span>
        {hasSample
          ? <button type="button" className="lf-btn" onClick={() => {
            if (act({ action: "clear_slate", scope: "sample", active_year: settings.active_year })) notify("Sample data removed");
          }}>Remove sample data</button>
          : <button type="button" className="lf-btn" onClick={() => {
            if (act({ action: "load_sample", ...sampleYear(data, year, today) })) notify("Sample data added");
          }}>Load sample year</button>}</div>
      <div className="lf-setting"><span>Clean {slate} slate<small>Deletes every task, watering, follow-up, priority, and review. Keeps your branches, roots, and settings.</small></span>
        <ConfirmButton label={`Clear to Clean ${slate} Slate`} confirm="Delete all entries" onConfirm={() => {
          if (act({ action: "clear_slate", scope: "all", active_year: slate })) notify(`Clean slate for ${slate}`);
        }} /></div>
    </section>
  </div>;
}
