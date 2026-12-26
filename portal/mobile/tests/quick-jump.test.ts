import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ADD_TASK_ID, MOBILE_PORTALS, TIMER_ID, mobileJumpItems, searchJump } from "../src/lib/quick-jump";
import { routes } from "./routes";
import type { LifeBranch } from "atlas-life/types";

const branch = (id: string, archived = false): LifeBranch => ({ id, name: `Branch ${id}`, color: "ember", portal_href: null, last_touched: null, notes: "", archived });

test("every destination in quick jump is a real screen, and every ?tab= value is one the screen accepts", () => {
  const known = routes();
  const accepts: Record<string, string[]> = { "/life": ["tree", "branches", "people"], "/finance": ["spending", "accounts", "transactions", "plan", "flows"] };
  for (const item of [...MOBILE_PORTALS, ...mobileJumpItems([branch("work")], "idle")].filter(i => i.href)) {
    const url = new URL(item.href!, "https://atlas.local");
    assert.ok(known.includes(url.pathname), `${item.href} is a route`);
    const tab = url.searchParams.get("tab");
    if (tab) assert.ok(accepts[url.pathname]?.includes(tab), `${item.href}: ${tab}`);
  }
  // the screens really do read those values
  assert.match(readFileSync(new URL("../src/app/(tabs)/life.tsx", import.meta.url), "utf8"), /"tree", "branches", "people"/);
  assert.match(readFileSync(new URL("../src/app/(tabs)/(home)/finance.tsx", import.meta.url), "utf8"), /const TABS: Tab\[\] = \["spending", "accounts", "transactions", "plan", "flows"\]/);
});

test("the list has actions first, then destinations, then only the active branches", () => {
  const items = mobileJumpItems([branch("work"), branch("old", true)], "idle");
  assert.deepEqual(items.slice(0, 4).map(i => i.group), ["Actions", "Actions", "Actions", "Actions"]);
  assert.deepEqual([...new Set(items.map(i => i.group))], ["Actions", "Portals", "Branches"]);
  assert.deepEqual(items.filter(i => i.group === "Branches").map(i => i.id), ["branch:work"]);
  assert.equal(new Set(items.map(i => i.id)).size, items.length, "ids are unique");
});

test("the timer action says what it will do", () => {
  const label = (status: "idle" | "running" | "paused") => mobileJumpItems([], status).find(i => i.id === TIMER_ID)!.label;
  assert.deepEqual([label("idle"), label("running"), label("paused")], ["Start focus timer", "Pause focus timer", "Resume focus timer"]);
});

test("search ranks the best match first and matches on keywords", () => {
  const items = mobileJumpItems([branch("work")], "idle");
  const top = (q: string) => searchJump(items, q)[0]?.label;
  assert.equal(top("timer"), "Start focus timer");
  assert.equal(top("fin acc"), "Finance — Accounts");
  assert.equal(top("net worth"), "Finance — Accounts");
  assert.equal(top("flashcards"), "Drills");
  assert.equal(top("follow up"), "Life — People");
  assert.equal(searchJump(items, "add").some(i => i.id === ADD_TASK_ID), true);
  assert.equal(searchJump(items, "zzzzqqq").length, 0);
  assert.equal(searchJump(items, "").length, items.length, "an empty query lists everything");
});
