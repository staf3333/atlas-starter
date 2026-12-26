import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QuickJumpTrigger } from "../components/quick-jump";
import { emptyLifeData } from "../lib/life/types";
import {
  STATIC_QUICK_JUMP_ITEMS,
  allQuickJumpItems,
  buildBranchJumpItems,
  filterQuickJumpItems,
  isQuickJumpDisabledPath,
  nextQuickJumpIndex,
  resolveQuickJumpNavigation,
  shouldOpenQuickJumpKey
} from "../lib/quick-jump";

const NOW = "2026-12-24T12:00:00+00:00";

test("shouldOpenQuickJumpKey matches Cmd+K and Ctrl+K cleanly and ignores unrelated modifiers", () => {
  assert.equal(shouldOpenQuickJumpKey({ key: "k", metaKey: true }), true);
  assert.equal(shouldOpenQuickJumpKey({ key: "K", ctrlKey: true }), true);
  assert.equal(shouldOpenQuickJumpKey({ key: "k" }), false);
  assert.equal(shouldOpenQuickJumpKey({ key: "k", metaKey: true, altKey: true }), false);
  assert.equal(shouldOpenQuickJumpKey({ key: "k", metaKey: true, shiftKey: true }), false);
  assert.equal(shouldOpenQuickJumpKey({ key: "k", metaKey: true, repeat: true }), false);
  assert.equal(shouldOpenQuickJumpKey({ key: "p", metaKey: true }), false);
});

test("Quick Jump stays disabled on /unlock and active on all portal routes", () => {
  assert.equal(isQuickJumpDisabledPath("/unlock"), true);
  assert.equal(isQuickJumpDisabledPath("/unlock/options"), true);
  assert.equal(isQuickJumpDisabledPath("/"), false);
  assert.equal(isQuickJumpDisabledPath("/life"), false);
  assert.equal(isQuickJumpDisabledPath("/finance"), false);
  assert.equal(isQuickJumpDisabledPath("/focus"), false);
  assert.equal(isQuickJumpDisabledPath("/drills"), false);
  assert.equal(isQuickJumpDisabledPath("/learn"), false);
});

test("Quick Jump combines all portals, dynamic active branches, and actions and ranks filtered matches", () => {
  const base = emptyLifeData(NOW);
  const branches = base.branches.map((branch, index) => index === 5 ? { ...branch, archived: true } : branch);
  const branchItems = buildBranchJumpItems(branches);
  assert.equal(branchItems.length, branches.length - 1);
  assert.equal(branchItems.find(item => item.id === "branch:branch-gym")?.href, "/life?branch=branch-gym#branches");
  assert.equal(branchItems.some(item => item.id === `branch:${branches[5].id}`), false);

  const items = allQuickJumpItems(branches);
  assert.equal(items.length, STATIC_QUICK_JUMP_ITEMS.length + branchItems.length);

  // Empty query preserves full list.
  assert.equal(filterQuickJumpItems(items, "   ").length, items.length);

  // Prefix / multi-token matching finds portals, branches, and actions accurately.
  assert.equal(filterQuickJumpItems(items, "focus")[0]?.href, "/focus");
  assert.equal(filterQuickJumpItems(items, "learn")[0]?.href, "/learn");
  assert.equal(filterQuickJumpItems(items, "meal pick")[0]?.href, "/learn");
  assert.equal(filterQuickJumpItems(items, "fin rev")[0]?.href, "/finance#review");
  assert.equal(filterQuickJumpItems(items, "sankey")[0]?.href, "/finance#flows");
  assert.equal(filterQuickJumpItems(items, "life gym")[0]?.href, "/life?branch=branch-gym#branches");
  assert.equal(filterQuickJumpItems(items, "privacy")[0]?.action, "toggle_privacy");
  assert.equal(filterQuickJumpItems(items, "daylight")[0]?.action, "toggle_theme");
  assert.deepEqual(filterQuickJumpItems(items, "zzzz-nonexistent"), []);
});

test("Quick Jump keyboard wrap-around and same-path hash vs router navigation plans work cleanly", () => {
  assert.equal(nextQuickJumpIndex(0, 1, 5), 1);
  assert.equal(nextQuickJumpIndex(4, 1, 5), 0);
  assert.equal(nextQuickJumpIndex(0, -1, 5), 4);
  assert.equal(nextQuickJumpIndex(-1, 1, 5), 0);
  assert.equal(nextQuickJumpIndex(-1, -1, 5), 4);
  assert.equal(nextQuickJumpIndex(0, 1, 0), -1);

  // Same pathname + search -> in-place hash switch for instant tab navigation.
  assert.deepEqual(
    resolveQuickJumpNavigation({ pathname: "/finance", search: "", hash: "#spending" }, "/finance#accounts"),
    { mode: "same-path-hash", href: "/finance#accounts" }
  );
  assert.deepEqual(
    resolveQuickJumpNavigation({ pathname: "/finance", search: "", hash: "#accounts" }, "/finance"),
    { mode: "same-path-hash", href: "/finance" }
  );
  assert.deepEqual(
    resolveQuickJumpNavigation({ pathname: "/life", search: "", hash: "#tree" }, "/life#people"),
    { mode: "same-path-hash", href: "/life#people" }
  );

  // Cross-portal or query-param branch deep-link -> App Router push.
  assert.deepEqual(
    resolveQuickJumpNavigation({ pathname: "/life", search: "", hash: "#tree" }, "/life?branch=branch-gym#branches"),
    { mode: "router", href: "/life?branch=branch-gym#branches" }
  );
  assert.deepEqual(
    resolveQuickJumpNavigation({ pathname: "/", search: "", hash: "" }, "/drills"),
    { mode: "router", href: "/drills" }
  );

  const triggerHtml = renderToStaticMarkup(React.createElement(QuickJumpTrigger));
  assert.match(triggerHtml, /⌘K/);
  assert.match(triggerHtml, /aria-label="Open Quick Jump \(Command\+K\)"/);
});
