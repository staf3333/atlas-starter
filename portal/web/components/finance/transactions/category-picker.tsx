"use client";

import React, { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { CategoryGroup } from "../../../lib/review";
import { categoryLabel, newSubcategory, searchCategories } from "../../../lib/categories";
import { Dropdown, DropdownChevron } from "../shared/dropdown";

const Catalog = createContext<{ groups: CategoryGroup[]; add: (parent: string, value: string) => void } | null>(null);

export function CategoryCatalog({ groups: initial, children }: { groups: CategoryGroup[]; children: ReactNode }) {
  const [groups, setGroups] = useState(initial);
  useEffect(() => {
    setGroups(current => initial.map(group => ({ ...group, categories: [...new Set([
      ...group.categories, ...(current.find(previous => previous.name === group.name)?.categories ?? [])
    ])].sort((a, b) => a.localeCompare(b)) })));
  }, [initial]);
  function add(parent: string, value: string) {
    setGroups(current => current.map(g => g.name !== parent || g.categories.includes(value) ? g :
      { ...g, categories: [...g.categories, value].sort((a, b) => a.localeCompare(b)) }));
  }
  return <Catalog.Provider value={{ groups, add }}>{children}</Catalog.Provider>;
}

export function CategoryPicker({ value, onChange, name, disabled = false }: {
  value: string; onChange: (value: string) => void; name?: string; disabled?: boolean;
}) {
  const catalog = useContext(Catalog);
  if (!catalog) throw new Error("Category catalog is missing");
  const { groups, add } = catalog;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [parent, setParent] = useState("");
  const [newName, setNewName] = useState("");
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const id = useId();
  const currentGroup = groups.find(g => g.categories.includes(value))?.name;
  const filtered = searchCategories(groups, query);
  const candidate = newSubcategory(groups, parent, newName);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.current?.showModal();
    if (matchMedia("(min-width:651px)").matches) search.current?.focus();
    return () => {
      document.body.style.overflow = previous;
      trigger.current?.focus();
    };
  }, [open]);

  function choose(next: string) {
    onChange(next);
    setOpen(false);
  }

  function startCreate(group = currentGroup ?? groups[0]?.name ?? "") {
    setParent(group);
    setNewName(query.trim());
    setError("");
    setCreating(true);
  }

  function create() {
    if (candidate.error) { setError(candidate.error); return; }
    add(parent, candidate.value);
    choose(candidate.value);
  }

  return <>
    {name && <input type="hidden" name={name} value={value} disabled={disabled} />}
    <button ref={trigger} type="button" className="category-trigger" disabled={disabled}
      aria-label={`Category: ${categoryLabel(value) || "Choose category"}`} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { setQuery(""); setCreating(false); setError(""); setOpen(true); }}>
      <span>{categoryLabel(value) || "Choose category"}</span><DropdownChevron />
    </button>
    {open && createPortal(<dialog ref={dialog} className="category-dialog" aria-labelledby={`${id}-title`}
      onCancel={e => { e.stopPropagation(); setOpen(false); }}
      onClick={e => { if (e.target === e.currentTarget) setOpen(false); }}
      onKeyDown={e => {
        if (creating || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
        const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>(".category-option")];
        if (!buttons.length) return;
        e.preventDefault();
        const index = buttons.findIndex(b => b === document.activeElement);
        const next = index < 0 ? (e.key === "ArrowDown" ? 0 : buttons.length - 1) :
          (index + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[next].focus();
      }}>
      <div className="category-panel">
        <header className="category-header">
          <h2 id={`${id}-title`}>{creating ? "Add subcategory" : "Choose category"}</h2>
          <button type="button" aria-label="Close category picker" onClick={() => setOpen(false)}>×</button>
        </header>
        {creating ? <div className="category-create">
          <label>Group<Dropdown label="Category group" value={parent}
            onChange={value => { setParent(value); setError(""); }}
            options={groups.map(group => ({ value: group.name, label: group.name }))} /></label>
          <label>Name<input autoFocus value={newName} maxLength={60} placeholder="e.g. Coffee"
            onChange={e => { setNewName(e.target.value); setError(""); }}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); create(); } }} /></label>
          <p className="meta">Added when you save the transaction.</p>
          {error && <p className="warning" role="alert">{error}</p>}
          <div className="category-create-actions">
            <button type="button" onClick={() => setCreating(false)}>Back</button>
            <button type="button" className="primary" onClick={create} disabled={!newName.trim()}>
              {candidate.existing ? "Use existing" : "Add & select"}</button>
          </div>
        </div> : <>
          <div className="category-search"><input ref={search} type="search" value={query}
            placeholder="Search all categories" aria-label="Search all categories"
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter") {
                e.preventDefault();
                const matches = filtered.flatMap(g => g.categories);
                if (matches.length === 1) choose(matches[0]);
                else dialog.current?.querySelector<HTMLButtonElement>(".category-option")?.focus();
              }
            }} /></div>
          <div className="category-results">
            {!filtered.length && <p className="meta category-empty">No matching categories.</p>}
            {filtered.map(g => <section key={g.name} aria-label={g.name}>
              <div className="category-group-head"><h3>{g.name}</h3>
                <button type="button" aria-label={`Add subcategory to ${g.name}`} onClick={() => startCreate(g.name)}>+</button>
              </div>
              {g.categories.map(c => <button type="button" key={c} className="category-option"
                aria-pressed={value === c} onClick={() => choose(c)}>
                <span>{categoryLabel(c)}</span><span aria-hidden="true">{value === c ? "✓" : ""}</span>
              </button>)}
            </section>)}
          </div>
          <footer className="category-footer"><button type="button" onClick={() => startCreate()}>+ Add subcategory</button>
            <button type="button" onClick={() => setOpen(false)}>Done</button></footer>
        </>}
      </div>
    </dialog>, document.body)}
  </>;
}
