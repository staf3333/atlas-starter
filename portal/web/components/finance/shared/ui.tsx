import React, { isValidElement, type ReactNode } from "react";
import { Money } from "./privacy";

export function Card({ title, children, className = "" }: { title?: string; children: ReactNode; className?: string }) {
  return <article className={`nf-card ${className}`}>{title && <h2>{title}</h2>}{children}</article>;
}

export function Disclosure({ title, children, defaultOpen = false }: { title: string; children: ReactNode; defaultOpen?: boolean }) {
  return <details className="nf-disclosure" open={defaultOpen || undefined}><summary>{title}</summary>{children}</details>;
}

export function DataTable({ headers, rows, numericColumns }: { headers: string[]; rows: ReactNode[][]; numericColumns?: number[] }) {
  const numeric = new Set(numericColumns ?? headers.flatMap((_, column) =>
    rows.some(row => typeof row[column] === "number" || isValidElement(row[column]) && row[column].type === Money) ? [column] : []));
  return <div className="nf-table-wrap"><table><thead><tr>{headers.map((header, column) =>
    <th key={`${column}-${header}`} scope="col" className={numeric.has(column) ? "nf-numeric" : undefined}>{header}</th>)}</tr></thead><tbody>{rows.map((row, i) =>
    <tr key={i}>{row.map((value, j) => <td key={j} className={numeric.has(j) ? "nf-numeric" : undefined}>{value}</td>)}</tr>)}</tbody></table></div>;
}

export function Segments<T extends string>({ label, options, selected, onChange }: {
  label: string; options: { value: T; label: string }[]; selected: T; onChange: (value: T) => void;
}) {
  return <div className="nf-segments" role="group" aria-label={label}>{options.map(option =>
    <button type="button" key={option.value} aria-pressed={selected === option.value}
      onClick={() => onChange(option.value)}>{option.label}</button>)}</div>;
}
