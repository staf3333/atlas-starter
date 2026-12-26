"use client";

import React, { useEffect, useId, useRef, type ReactNode } from "react";

export function DetailsDialog({ title, open, close, children, sectionKey, className = "" }: {
  title: string; open: boolean; close: () => void; children: ReactNode; sectionKey?: string | null; className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null), body = useRef<HTMLDivElement>(null), id = useId();
  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement, previous = document.body.style.overflow;
    document.body.style.overflow = "hidden"; dialog.current?.showModal();
    return () => {
      dialog.current?.close(); document.body.style.overflow = previous;
      if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
    };
  }, [open]);
  useEffect(() => { if (open && body.current) body.current.scrollTop = 0; }, [open, sectionKey]);
  return <dialog ref={dialog} className={`activity-dialog nf-details-dialog ${className}`} aria-labelledby={id}
    onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); close(); } }}>
    <header><h2 id={id}>{title}</h2><button type="button" onClick={close} aria-label={`Close ${title.toLowerCase()}`}>×</button></header>
    <div ref={body} className="nf-details-body">{children}</div>
    <footer><button type="button" onClick={close}>Done</button></footer>
  </dialog>;
}

export function DetailTabs<T extends string>({ label, tabs, selected, onChange }: {
  label: string; tabs: readonly { value: T; label: string }[]; selected: T; onChange: (value: T) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = list.current;
    if (!node) return;
    const reveal = () => {
      const button = node.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!button || !node.clientWidth) return;
      if (button.offsetLeft < node.scrollLeft) node.scrollLeft = button.offsetLeft;
      else if (button.offsetLeft + button.offsetWidth > node.scrollLeft + node.clientWidth) {
        node.scrollLeft = button.offsetLeft + button.offsetWidth - node.clientWidth;
      }
    };
    reveal();
    const observer = new ResizeObserver(reveal); observer.observe(node);
    return () => observer.disconnect();
  }, [selected]);
  return <div ref={list} className="nf-detail-tabs" role="group" aria-label={label}>{tabs.map(tab =>
    <button type="button" key={tab.value} aria-pressed={selected === tab.value} onClick={() => onChange(tab.value)}>
      {tab.label}</button>)}</div>;
}
