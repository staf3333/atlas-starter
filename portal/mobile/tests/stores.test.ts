import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { createElement, useState } from "react";
import { renderToString } from "react-dom/server";
import { createStore } from "../src/stores/create-store";

test("one store instance is shared by every reader under its provider", () => {
  let instances = 0;
  const { Provider, useStore } = createStore("counter", () => { instances++; return useState(() => ({ n: 41 }))[0]; });
  const Reader = ({ id }: { id: string }) => createElement("i", { id }, String(useStore().n + 1));
  const html = renderToString(createElement(Provider, null, createElement(Reader, { id: "a" }), createElement(Reader, { id: "b" })));
  assert.match(html, /<i id="a">42<\/i>/);
  assert.match(html, /<i id="b">42<\/i>/);
  assert.equal(instances, 1, "the hook ran once, not once per reader");
});

test("reading a store outside its provider fails loudly instead of returning nothing", () => {
  const { useStore } = createStore("orphan", () => 1);
  const Reader = () => createElement("i", null, String(useStore()));
  assert.throws(() => renderToString(createElement(Reader)), /orphan store is only available/);
});

// The reason stores exist: two copies of a data hook would hold separate caches and flush the same pending queue.
const walk = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : /\.tsx?$/.test(name) ? [path] : [];
});

test("only the stores run the workspace data hooks; screens and components read the shared stores", () => {
  const src = new URL("../src/", import.meta.url).pathname;
  const hooks = /from "@\/lib\/use-(life|drills|learn|finance|timer)"/;
  const offenders = walk(src)
    .filter(file => !relative(src, file).startsWith("stores/") && !/^lib\/use-/.test(relative(src, file)))
    .filter(file => hooks.test(readFileSync(file, "utf8")))
    .map(file => relative(src, file));
  assert.deepEqual(offenders, [], "import the store from @/stores instead of running the hook again");
});

test("every workspace store is mounted by AppData", () => {
  const index = readFileSync(new URL("../src/stores/index.tsx", import.meta.url), "utf8");
  for (const name of ["Focus", "Life", "Drills", "Learn", "Finance"]) {
    assert.match(index, new RegExp(`<${name}Provider>`), `${name}Provider is mounted`);
    assert.match(index, new RegExp(`use${name}Store`), `use${name}Store is exported`);
  }
});

test("every root screen is built on Screen, so the mini timer shows above the tab bar everywhere", () => {
  const app = new URL("../src/app/(tabs)/", import.meta.url).pathname;
  for (const file of ["(home)/index.tsx", "(home)/focus.tsx", "(home)/learn.tsx", "drills.tsx", "life.tsx", "account.tsx"]) {
    assert.match(readFileSync(join(app, file), "utf8"), /<Screen[ >]/, `${file} uses <Screen>`);
  }
  // Every Finance screen goes through the shared frame, which is built on Screen.
  for (const file of ["index", "spending", "accounts", "transactions", "plan", "flows"]) {
    assert.match(readFileSync(join(app, `(home)/finance/${file}.tsx`), "utf8"), /<FinanceScreen /, `finance/${file} uses <FinanceScreen>`);
  }
  assert.match(readFileSync(new URL("../src/components/finance/finance-screen.tsx", import.meta.url), "utf8"), /<Screen /);
  const ui = readFileSync(new URL("../src/components/ui.tsx", import.meta.url), "utf8");
  assert.match(ui, /\{mini && <MiniTimer \/>\}/);
  assert.match(ui, /<QuickButton \/>/);
});

test("the quick-jump button never imports the sheet that imports ui (no import cycle)", () => {
  const read = (path: string) => readFileSync(new URL(`../src/components/quick/${path}`, import.meta.url), "utf8");
  assert.doesNotMatch(read("quick-context.tsx"), /quick-sheet|@\/components\/ui/);
  assert.match(read("quick-provider.tsx"), /quick-sheet/);
});
