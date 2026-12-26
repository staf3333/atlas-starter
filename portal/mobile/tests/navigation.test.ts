import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { CACHE_KEYS, KEYS, PROTECTED_KEYS } from "../src/lib/storage-keys";
import { TABS, WORKSPACES } from "../src/lib/workspaces";

const app = new URL("../src/app/", import.meta.url).pathname;
const src = new URL("../src/", import.meta.url).pathname;
const walk = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : /\.tsx?$/.test(name) ? [path] : [];
});

/** The URL a route file answers to: group folders such as (tabs) and (home) are not part of it. */
function urlOf(file: string): string | null {
  const parts = relative(app, file).replace(/\.tsx?$/, "").split(sep).filter(part => !/^\(.*\)$/.test(part));
  if (parts.at(-1)?.startsWith("_")) return null;
  if (parts.at(-1) === "index") parts.pop();
  return `/${parts.join("/")}`;
}
const routes = walk(app).map(urlOf).filter((url): url is string => url !== null).sort();

test("every screen is still reachable at its old address", () => {
  assert.deepEqual(routes, ["/", "/account", "/drills", "/finance", "/finance/accounts", "/finance/flows", "/finance/plan", "/finance/spending", "/finance/transactions", "/focus", "/learn", "/life"]);
});

test("the tab bar has the four planned tabs, in order, and never more than five", () => {
  const layout = readFileSync(join(app, "(tabs)/_layout.tsx"), "utf8");
  const names = [...layout.matchAll(/<Tabs\.Screen name="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(names, ["(home)", "drills", "life", "account"]);
  assert.deepEqual([...TABS], names);
  assert.ok(names.length <= 5);
});

test("workspaces open where they say: tab workspaces have a tab, pushed ones sit in the Home stack", () => {
  for (const workspace of WORKSPACES) {
    assert.ok(routes.includes(workspace.href), `${workspace.href} is a real route`);
    const file = walk(app).find(f => urlOf(f) === workspace.href)!;
    const inHome = relative(app, file).startsWith(join("(tabs)", "(home)"));
    if (workspace.surface === "tab") assert.ok((TABS as readonly string[]).includes(workspace.key), `${workspace.key} has a tab`);
    else assert.ok(inHome, `${workspace.key} opens on top of Home`);
  }
  assert.deepEqual(WORKSPACES.map(w => w.key).sort(), ["drills", "finance", "focus", "learn", "life"]);
});

test("a pushed screen opened directly still has Home underneath to go back to", () => {
  assert.match(readFileSync(join(app, "(tabs)/(home)/_layout.tsx"), "utf8"), /anchor: "index"/);
});

test("clearing the cache can never touch unsent changes, the timer or preferences", () => {
  assert.equal(CACHE_KEYS.filter(key => PROTECTED_KEYS.includes(key)).length, 0);
  assert.equal(new Set([...CACHE_KEYS, ...PROTECTED_KEYS]).size, CACHE_KEYS.length + PROTECTED_KEYS.length, "no key is listed twice");
  for (const queue of [KEYS.life.pending, KEYS.drills.pending, KEYS.learn.pending, KEYS.focus.pending, KEYS.focus.timer]) assert.ok(PROTECTED_KEYS.includes(queue), queue);
});

test("storage keys keep their old names, so nobody's saved data is orphaned", () => {
  assert.deepEqual(
    [KEYS.life.cache, KEYS.life.pending, KEYS.drills.cache, KEYS.drills.pending, KEYS.learn.cache, KEYS.learn.pending],
    ["atlas.life.cache.v1", "atlas.life.pendingOps.v1", "atlas.drills.cache.v1", "atlas.drills.pendingOps.v1", "atlas.learn.cache.v1", "atlas.learn.pendingOps.v1"]);
  assert.deepEqual([KEYS.focus.timer, KEYS.focus.pending, KEYS.focus.notification, KEYS.theme],
    ["atlas.focus.timer.v1", "atlas.focus.pendingOps.v1", "atlas.focus.notification.v1", "atlas.theme.v1"]);
  assert.deepEqual([KEYS.finance.core, KEYS.finance.hidden], ["atlas.finance.core.v1", "atlas.finance.hidden.v1"]);
  // Finance's lazy sections build their key from the section name; it must match the names the cache list uses.
  const store = readFileSync(join(src, "lib/finance-store.ts"), "utf8");
  assert.match(store, /`atlas\.finance\.\$\{name\}\.v1`/);
  assert.equal(`atlas.finance.${"review"}.v1`, KEYS.finance.review);
  assert.equal(`atlas.finance.${"flows"}.v1`, KEYS.finance.flows);
});

test("storage key strings live in one place", () => {
  const literal = /"atlas\.(life|drills|learn|focus|theme|finance)[^"]*"/;
  const offenders = walk(src).filter(f => !f.endsWith("lib/storage-keys.ts")).filter(f => literal.test(readFileSync(f, "utf8"))).map(f => relative(src, f));
  assert.deepEqual(offenders, []);
});
