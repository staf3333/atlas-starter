#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..");
const demoDir = path.join(webRoot, "demo-data");
const targetDir = process.env.ATLAS_PUBLICATION_DIR
  ? path.resolve(process.env.ATLAS_PUBLICATION_DIR)
  : path.join(webRoot, ".atlas-local-data");

const force = process.argv.includes("--force");
const BASE_DATE = "2026-12-26";

function todayIsoDate() {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function daysBetween(fromIso, toIso) {
  const fromMs = Date.parse(`${fromIso}T12:00:00Z`);
  const toMs = Date.parse(`${toIso}T12:00:00Z`);
  return Math.round((toMs - fromMs) / 86400000);
}

function shiftDate(isoDate, deltaDays) {
  if (!deltaDays) return isoDate;
  const ms = Date.parse(`${isoDate}T12:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
}

function shiftTimestampDate(isoTs, deltaDays) {
  if (!deltaDays || typeof isoTs !== "string" || isoTs.length < 10) return isoTs;
  return `${shiftDate(isoTs.slice(0, 10), deltaDays)}${isoTs.slice(10)}`;
}

function refreshDemoPayload(filename, rawText, nowIso, todayDate) {
  const deltaDays = daysBetween(BASE_DATE, todayDate);
  const data = JSON.parse(rawText);

  if (filename === "finance.json") {
    data.generated_at = nowIso;
    data.oldest_fetch = nowIso;
    if (data.data) {
      data.data.generated_at = nowIso;
      if (data.data.live) {
        data.data.live.last_success = nowIso;
        if (Array.isArray(data.data.live.coverage)) {
          for (const row of data.data.live.coverage) {
            if (typeof row.fetched === "string") row.fetched = nowIso;
          }
        }
      }
      if (Array.isArray(data.data.plaid)) {
        for (const conn of data.data.plaid) {
          conn.last_success = nowIso;
          conn.last_attempt = nowIso;
        }
      }
    }
    return `${JSON.stringify(data, null, 2)}\n`;
  }

  if (filename === "focus.json") {
    data.updated_at = nowIso;
    if (deltaDays !== 0) {
      if (data.settings) {
        data.settings.sprint_start_date = shiftDate(data.settings.sprint_start_date, deltaDays);
        data.settings.sprint_end_date = shiftDate(data.settings.sprint_end_date, deltaDays);
      }
      if (Array.isArray(data.sessions)) {
        for (const s of data.sessions) {
          s.date = shiftDate(s.date, deltaDays);
          s.started_at = shiftTimestampDate(s.started_at, deltaDays);
          s.ended_at = shiftTimestampDate(s.ended_at, deltaDays);
        }
      }
    }
    return `${JSON.stringify(data, null, 2)}\n`;
  }

  if (filename === "life.json") {
    data.updated_at = nowIso;
    if (deltaDays !== 0) {
      const currentYear = Number(todayDate.slice(0, 4));
      if (data.settings) data.settings.active_year = currentYear;
      if (Array.isArray(data.branches)) {
        for (const b of data.branches) {
          if (b.last_touched) b.last_touched = shiftDate(b.last_touched, deltaDays);
        }
      }
      if (Array.isArray(data.root_logs)) {
        for (const log of data.root_logs) {
          log.date = shiftDate(log.date, deltaDays);
          log.created_at = shiftTimestampDate(log.created_at, deltaDays);
        }
      }
      if (Array.isArray(data.tasks)) {
        for (const task of data.tasks) {
          if (task.completed_date) task.completed_date = shiftDate(task.completed_date, deltaDays);
          if (task.due_date) task.due_date = shiftDate(task.due_date, deltaDays);
          task.created_at = shiftTimestampDate(task.created_at, deltaDays);
        }
      }
      if (Array.isArray(data.people)) {
        for (const person of data.people) {
          if (person.follow_up_date) person.follow_up_date = shiftDate(person.follow_up_date, deltaDays);
          if (person.completed_date) person.completed_date = shiftDate(person.completed_date, deltaDays);
        }
      }
      if (Array.isArray(data.reviews)) {
        for (const review of data.reviews) {
          review.date = shiftDate(review.date, deltaDays);
          review.week_of = shiftDate(review.week_of, deltaDays);
        }
      }
    }
    return `${JSON.stringify(data, null, 2)}\n`;
  }

  if (filename === "drills.json") {
    data.updated_at = nowIso;
    return `${JSON.stringify(data, null, 2)}\n`;
  }

  return rawText;
}

if (!existsSync(demoDir)) {
  console.error(`Demo data directory not found: ${demoDir}`);
  process.exit(1);
}

if (force && existsSync(targetDir)) {
  rmSync(targetDir, { recursive: true, force: true });
}

mkdirSync(targetDir, { recursive: true, mode: 0o700 });

const nowIso = new Date().toISOString();
const todayDate = todayIsoDate();
const files = readdirSync(demoDir).filter(name => name.endsWith(".json")).sort();
let seeded = 0;

for (const file of files) {
  const src = path.join(demoDir, file);
  const dst = path.join(targetDir, file);
  if (!force && existsSync(dst)) continue;
  const raw = readFileSync(src, "utf8");
  const refreshed = refreshDemoPayload(file, raw, nowIso, todayDate);
  if (refreshed === raw) {
    copyFileSync(src, dst);
  } else {
    writeFileSync(dst, refreshed, { encoding: "utf8", mode: 0o600 });
  }
  seeded += 1;
}

if (force) {
  console.log(`Reset local Atlas demo data (${seeded} files) in ${targetDir}`);
} else if (seeded > 0) {
  console.log(`Seeded local Atlas demo data (${seeded} files) into ${targetDir}`);
}
