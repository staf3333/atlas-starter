import { date as decodeDate } from "./decoder";

export const COLORS = Array.from({ length: 9 }, (_, i) => `var(--chart-${i + 1})`);

export function chartColor(color: string): string {
  const mapping: Record<string, string> = {
    "#58a6ff": "var(--chart-1)", "#bc8cff": "var(--chart-2)", "#3ecf8e": "var(--chart-3)",
    "#3fb950": "var(--chart-3)", "#56d364": "var(--chart-3)", "#2ea043": "var(--chart-3)",
    "#7ee787": "var(--chart-3)", "#f2b84b": "var(--chart-4)", "#d29922": "var(--chart-4)",
    "#e3b341": "var(--chart-4)", "#39c5cf": "var(--chart-5)", "#f778ba": "var(--chart-6)",
    "#db61a2": "var(--chart-6)", "#ffa657": "var(--chart-7)", "#db6d28": "var(--chart-7)",
    "#a5d6ff": "var(--chart-8)", "#8b949e": "var(--chart-9)", "#a371f7": "var(--chart-2)",
    "#ff6b6b": "var(--negative)", "#f85149": "var(--negative)", "#ff7b72": "var(--negative)"
  };
  return mapping[color] ?? color;
}

export function maskFinancialText(value: string): string {
  return value.replace(/[−-]?\$\s?[\d,]+(?:\.\d+)?[KMB]?/g, "$•••")
    .replace(/\b[\d,]+(?:\.\d+)?(?=\s+(?:gross\s+)?(?:shares|units)\b)/gi, "•••");
}

export function money(value: number | null, compact = false): string {
  if (value === null) return "Unknown";
  if (!Number.isFinite(value)) throw new Error("Cannot format a non-finite financial value");
  return new Intl.NumberFormat("en-US", {
    style: "currency", currency: "USD", maximumFractionDigits: compact ? 0 : 2,
    minimumFractionDigits: compact ? 0 : 2
  }).format(value / 100);
}

export function compactMoney(value: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD",
    notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(value / 100);
}

export function monthLabel(month: string, short = false): string {
  return new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-US",
    { month: short ? "short" : "long", ...(short ? {} : { year: "numeric" }), timeZone: "UTC" });
}

export function dateLabel(iso: string): string {
  decodeDate(iso, "display date");
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US",
    { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function dateTimeLabel(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(iso)) {
    throw new Error("Cannot format a timestamp without a valid time zone.");
  }
  decodeDate(iso.slice(0, 10), "display timestamp date");
  const parsed = new Date(iso);
  if (!Number.isFinite(parsed.getTime())) throw new Error("Cannot format an invalid timestamp.");
  const hour = parsed.getUTCHours(), minute = String(parsed.getUTCMinutes()).padStart(2, "0");
  return `${dateLabel(parsed.toISOString().slice(0, 10))} · ${hour % 12 || 12}:${minute} ${hour < 12 ? "AM" : "PM"} UTC`;
}

export function localDateLabel(isoTimestamp: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(isoTimestamp)) {
    throw new Error("Cannot format a local date without a valid timestamp.");
  }
  const parsed = new Date(isoTimestamp);
  if (!Number.isFinite(parsed.getTime())) throw new Error("Cannot format an invalid timestamp.");
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function localDateTimeLabel(isoTimestamp: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(isoTimestamp)) {
    throw new Error("Cannot format a local timestamp without a valid time zone.");
  }
  decodeDate(isoTimestamp.slice(0, 10), "display timestamp date");
  const parsed = new Date(isoTimestamp);
  if (!Number.isFinite(parsed.getTime())) throw new Error("Cannot format an invalid timestamp.");
  const date = parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const time = parsed.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  return `${date} · ${time}`;
}

export function observationLabel(value: string | null | undefined): string {
  if (value === null || value === undefined) return "Not supplied";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return dateLabel(value);
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return dateTimeLabel(value);
  return value;
}

export function dollars(value: string): number | null {
  if (!value.trim()) return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) throw new Error("Use a nonnegative amount with up to two decimal places.");
  const [whole, fraction = ""] = value.trim().split(".");
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(result)) throw new Error("Amount is too large to calculate safely.");
  return result;
}
