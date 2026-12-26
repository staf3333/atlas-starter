import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pickMealItem } from "atlas-learn/picker";
import { applyLearningOps, validateLearningBatch } from "atlas-learn/validation";
import type { LearningItem, LearningOp } from "atlas-learn/types";
import { buildAdd, buildDelete, buildPriority, buildStatus, nextPriority, openableUrl } from "../src/lib/learn-engine";

const NOW = "2026-12-26T10:00:00.000Z";
const rid = () => `req-${randomUUID()}`;
const add = (title: string, url: string, priority: "now" | "next" | "variation" = "next"): LearningOp => {
  const result = buildAdd({ url, title, topic: "SD", reason: "", priority }, rid(), `learn-${randomUUID()}`, NOW);
  assert.ok("op" in result, "error" in result ? result.error : "");
  return result.op;
};
const itemsOf = (ops: LearningOp[], base: LearningItem[] = []) => applyLearningOps(base, ops);

test("adding a link detects video vs article and shows up queued immediately", () => {
  const [video, article] = itemsOf([add("Talk", "https://www.youtube.com/watch?v=abc123"), add("Post", "https://example.com/post")]);
  assert.deepEqual([video.kind, article.kind].sort(), ["article", "youtube"]);
  assert.ok(itemsOf([add("Talk", "https://youtu.be/abc123")]).every(item => item.status === "queued" && item.completed_at === null));
});

test("bad input is explained before anything is queued", () => {
  const bad = (url: string, title = "A title") => buildAdd({ url, title, topic: "SD", reason: "", priority: "now" }, rid(), "learn-x1", NOW);
  assert.ok("error" in bad("http://example.com/insecure"), "https only");
  assert.ok("error" in bad("javascript:alert(1)"));
  assert.ok("error" in bad("not a url"));
  assert.ok("error" in bad("https://example.com/ok", "   "), "a title is required");
  assert.ok("op" in bad("https://example.com/ok"));
});

test("done, requeue, priority and delete are all projected before the server answers", () => {
  const first = add("One", "https://example.com/1", "next");
  const base = itemsOf([first]);
  const item = base[0];
  const finished = itemsOf([buildStatus(item, "done", rid(), NOW)], base)[0];
  assert.deepEqual([finished.status, finished.completed_at], ["done", NOW]);
  assert.equal(itemsOf([buildStatus(finished, "queued", rid(), NOW)], [finished])[0].completed_at, null);
  assert.equal(itemsOf([buildPriority(item, "now", rid())], base)[0].priority, "now");
  assert.deepEqual(itemsOf([buildDelete(item, rid())], base), []);
  assert.equal(nextPriority("now"), "next");
  assert.equal(nextPriority("variation"), "now");
});

test("queued items sort by tier and finished ones sink to the end", () => {
  const ops = [add("V", "https://example.com/v", "variation"), add("N", "https://example.com/n", "now"), add("X", "https://example.com/x", "next")];
  const sorted = itemsOf(ops);
  assert.deepEqual(sorted.map(i => i.priority), ["now", "next", "variation"]);
  const withDone = itemsOf([buildStatus(sorted[0], "done", rid(), NOW)], sorted);
  assert.equal(withDone.at(-1)?.id, sorted[0].id);
});

test("the meal pick leans toward Now (about 70/30), never repeats, and falls back when a tier is empty", () => {
  const items = itemsOf([add("N1", "https://example.com/n1", "now"), add("X1", "https://example.com/x1", "next")]);
  const [nowItem, nextItem] = [items.find(i => i.priority === "now")!, items.find(i => i.priority === "next")!];
  assert.equal(pickMealItem(items, { random: () => 0.1 })?.id, nowItem.id);
  assert.equal(pickMealItem(items, { random: () => 0.9 })?.id, nextItem.id);
  assert.equal(pickMealItem(items, { random: () => 0.1, excludeId: nowItem.id })?.id, nextItem.id, "avoids repeating the last pick");
  assert.equal(pickMealItem([nowItem], { random: () => 0.9 })?.id, nowItem.id);
  assert.equal(pickMealItem([], {}), null);
});

test("ops the app builds pass the server's batch validation, and only https links may be opened", () => {
  const ops = [add("A", "https://example.com/a"), add("B", "https://example.com/b")];
  assert.equal(validateLearningBatch({ ops }).length, 2);
  assert.equal(openableUrl("https://example.com/a"), "https://example.com/a");
  for (const bad of ["http://example.com", "tel:+15555550100", "javascript:alert(1)", "file:///etc/passwd", ""]) assert.equal(openableUrl(bad), null);
});
