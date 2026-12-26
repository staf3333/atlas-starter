"use client";

import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { dropdownOptions, dropdownPlacement, nextOption, type DropdownOption } from "../../../lib/finance/dropdown";

export function DropdownChevron() {
  return <svg className="finance-dropdown-chevron" viewBox="0 0 20 20" aria-hidden="true">
    <path d="m5 7.5 5 5 5-5" /></svg>;
}

export function Dropdown<T extends string>({ label, value, options, onChange, name, disabled = false,
  searchable = options.length > 8, className = "" }: {
  label: string; value: T; options: readonly DropdownOption<T>[]; onChange: (value: T) => void;
  name?: string; disabled?: boolean; searchable?: boolean; className?: string;
}) {
  const id = useId(), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null), typeahead = useRef({ text: "", at: 0 });
  const [open, setOpen] = useState(false), [query, setQuery] = useState(""), [active, setActive] = useState(-1);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [position, setPosition] = useState({ left: 0, top: 0, width: 180, maxHeight: 280 });
  const filtered = dropdownOptions(options, query), selected = options.find(option => option.value === value);
  const close = useCallback((restore = true) => {
    if (menu.current?.matches(":popover-open")) menu.current.hidePopover();
    setOpen(false);
    if (restore) trigger.current?.focus({ preventScroll: true });
  }, []);

  function show(direction: 1 | -1 = 1, text = "") {
    if (disabled || trigger.current?.matches(":disabled") || !options.some(option => !option.disabled)) return;
    setQuery(text);
    const choices = dropdownOptions(options, text), index = choices.findIndex(option => option.value === value && !option.disabled);
    setActive(index >= 0 ? index : nextOption(choices, direction === 1 ? -1 : 0, direction));
    setHost(trigger.current?.closest("dialog") ?? document.body); setOpen(true);
  }

  const reposition = useCallback(() => {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || trigger.current?.closest("[hidden]")) { close(false); return; }
    const viewport = window.visualViewport;
    setPosition(dropdownPlacement(rect, {
      width: viewport?.width ?? window.innerWidth, height: viewport?.height ?? window.innerHeight,
      top: viewport?.offsetTop, left: viewport?.offsetLeft
    }, Math.min(320, Math.max(52, dropdownOptions(options, query).length * 40 + 12 + (searchable ? 48 : 0)))));
  }, [close, options, query, searchable]);

  useLayoutEffect(() => {
    if (!open) return;
    reposition();
    const node = menu.current;
    if (node && typeof node.showPopover === "function") node.showPopover();
    if (searchable) search.current?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !node?.contains(event.target)) close(false);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
    };
    const scroll = (event: Event) => { if (!(event.target instanceof Node) || !node?.contains(event.target)) reposition(); };
    document.addEventListener("pointerdown", outside, true); document.addEventListener("keydown", escape, true);
    document.addEventListener("scroll", scroll, true); window.addEventListener("resize", reposition);
    window.visualViewport?.addEventListener("resize", reposition);
    const observer = new ResizeObserver(reposition); if (trigger.current) observer.observe(trigger.current);
    return () => {
      if (node?.matches(":popover-open")) node.hidePopover();
      document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", escape, true);
      document.removeEventListener("scroll", scroll, true); window.removeEventListener("resize", reposition);
      window.visualViewport?.removeEventListener("resize", reposition); observer.disconnect();
    };
  }, [open, close, reposition, searchable]);
  useEffect(() => { if (disabled) close(false); }, [disabled, close]);
  useEffect(() => {
    if (open && active >= 0) menu.current?.querySelector(`[data-option-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  function choose(index: number) {
    const option = filtered[index];
    if (!option || option.disabled) return;
    onChange(option.value); close();
  }

  function keyboard(event: KeyboardEvent<HTMLElement>, inSearch = false) {
    if (event.key === "Tab" && open) { close(); return; }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (!open) { show(event.key === "ArrowUp" || event.key === "End" ? -1 : 1); return; }
      setActive(event.key === "Home" ? nextOption(filtered, -1, 1) :
        event.key === "End" ? nextOption(filtered, 0, -1) : nextOption(filtered, active, event.key === "ArrowDown" ? 1 : -1));
      return;
    }
    if (event.key === "Enter" || !inSearch && event.key === " ") {
      event.preventDefault(); if (open) choose(active); else show(); return;
    }
    if (!inSearch && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      if (!open && searchable) { show(1, event.key); return; }
      const text = Date.now() - typeahead.current.at < 700 ? typeahead.current.text + event.key : event.key;
      typeahead.current = { text, at: Date.now() };
      const start = open ? active : options.findIndex(option => option.value === value);
      for (let step = 1; step <= filtered.length; step++) {
        const index = (start + step + filtered.length) % filtered.length;
        const option = filtered[index];
        if (!option.disabled && option.label.toLocaleLowerCase().startsWith(text.toLocaleLowerCase())) {
          if (open) setActive(index); else onChange(option.value);
          break;
        }
      }
    }
  }

  return <div className={`finance-dropdown ${className}`}>
    {name && <input type="hidden" name={name} value={value} disabled={disabled} />}
    <button ref={trigger} type="button" role="combobox" aria-label={label} aria-haspopup="listbox"
      aria-expanded={open} aria-controls={`${id}-options`} aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
      className="finance-dropdown-trigger" disabled={disabled} onKeyDown={event => keyboard(event)}
      onClick={() => open ? close() : show()}>
      <span title={selected?.label}>{selected?.label ?? "Choose…"}</span><DropdownChevron />
    </button>
    {open && host && createPortal(<div ref={menu} popover="manual" className="finance-dropdown-menu"
      onToggle={event => { if (event.newState === "closed") close(); }}
      data-open={open} style={{ left: position.left, top: position.top, width: position.width, maxHeight: position.maxHeight }}>
      {searchable && <div className="finance-dropdown-search"><input ref={search} type="search" role="combobox"
        aria-label={`Search ${label.toLowerCase()}`} aria-controls={`${id}-options`} aria-expanded="true"
        aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined} autoComplete="off"
        value={query} placeholder="Search options" onKeyDown={event => keyboard(event, true)}
        onChange={event => { setQuery(event.target.value); setActive(nextOption(dropdownOptions(options, event.target.value), -1, 1)); }} /></div>}
      <div className="finance-dropdown-options" id={`${id}-options`} role="listbox" aria-label={label}>
        {filtered.map((option, index) => <div key={option.value} id={`${id}-${index}`} role="option"
          data-option-index={index} aria-selected={value === option.value} aria-disabled={option.disabled || undefined}
          className={`finance-dropdown-option${active === index ? " active" : ""}`}
          onPointerMove={() => { if (!option.disabled) setActive(index); }}
          onPointerDown={event => event.preventDefault()} onClick={() => choose(index)}>
          <span>{option.label}</span>{value === option.value && <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8" /></svg>}
        </div>)}
        {!filtered.length && <p className="finance-dropdown-empty" role="status">No matching options.</p>}
      </div>
    </div>, host)}
  </div>;
}
