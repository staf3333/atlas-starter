import test from "node:test";
import assert from "node:assert/strict";
import { createInitialTimerSnapshot, hydrateTimerSnapshot } from "atlas-focus/timer";
import { DEFAULT_FOCUS_SETTINGS, type FocusOp } from "atlas-focus/types";
import { validateFocusBatch } from "atlas-focus/decoder";
import { finishEarly, formatClock, remainingMs, resetPhase, setCategory, startOrPause } from "../src/lib/timer-engine";
import { endNotification, notifyAt } from "../src/lib/notify-core";
import { dequeue, enqueue, flush, parseQueue, MAX_BATCH } from "../src/lib/pending";

const settings = { ...DEFAULT_FOCUS_SETTINGS };
const T0 = Date.parse("2026-12-26T10:00:00");
let n = 0;
const makeId = () => `sess-${++n}`;

test("start, pause and resume keep the remaining time", () => {
  const idle = createInitialTimerSnapshot(settings, "2026-12-26");
  const running = startOrPause(idle, T0);
  assert.equal(running.targetEndAt, T0 + 25 * 60_000);
  const paused = startOrPause(running, T0 + 10 * 60_000);
  assert.equal(paused.status, "paused");
  assert.equal(paused.remainingMs, 15 * 60_000);
  assert.equal(paused.targetEndAt, null);
  const resumed = startOrPause(paused, T0 + 20 * 60_000);
  assert.equal(resumed.targetEndAt, T0 + 35 * 60_000);
  assert.equal(resumed.startedAt, T0, "the original start time is kept");
  assert.equal(remainingMs(resumed, T0 + 30 * 60_000), 5 * 60_000);
});

test("finishing a focus phase early saves the time actually spent and moves to a break", () => {
  const running = startOrPause(createInitialTimerSnapshot(settings, "2026-12-26"), T0);
  const result = finishEarly(running, settings, T0 + 12 * 60_000, makeId);
  assert.equal(result.completedSession?.duration_minutes, 12);
  assert.equal(result.completedSession?.source, "timer");
  assert.equal(result.snapshot.mode, "short_break");
  assert.equal(result.snapshot.status, "idle");
  const op: FocusOp = { request_id: "req-1", action: "upsert_session", session: result.completedSession! };
  assert.equal(validateFocusBatch({ ops: [op] }).length, 1, "the server accepts what the timer produces");
});

test("a timer that ended while the app was closed is recovered and saved once", () => {
  const running = startOrPause(createInitialTimerSnapshot(settings, "2026-12-26"), T0);
  const hydrated = hydrateTimerSnapshot(running, settings, T0 + 40 * 60_000, { makeId });
  assert.ok(hydrated.kind === "recovered");
  assert.equal(hydrated.completion.completedSession?.duration_minutes, 25);
  assert.equal(hydrated.completion.snapshot.status, "idle");
  const still = hydrateTimerSnapshot(running, settings, T0 + 5 * 60_000, { makeId });
  assert.ok(still.kind === "active");
  assert.equal(still.snapshot.remainingMs, 20 * 60_000);
});

test("reset, category choice and clock formatting", () => {
  const running = startOrPause(createInitialTimerSnapshot(settings, "2026-12-26"), T0);
  assert.equal(resetPhase(running, settings).status, "idle");
  assert.equal(resetPhase(running, settings).remainingMs, 25 * 60_000);
  assert.equal(setCategory(running, "Reading").category, running.category, "locked while running");
  assert.equal(setCategory(resetPhase(running, settings), "Reading").category, "Reading");
  assert.equal(formatClock(25 * 60_000), "25:00");
  assert.equal(formatClock(61_001), "01:02");
  assert.equal(formatClock(0), "00:00");
});

test("notifications are scheduled only for a timer that is running and ends soon enough to matter", () => {
  assert.equal(notifyAt("running", T0 + 60_000, T0), T0 + 60_000);
  assert.equal(notifyAt("running", T0 + 500, T0), null);
  assert.equal(notifyAt("paused", null, T0), null);
  assert.equal(notifyAt("idle", T0 + 60_000, T0), null);
  assert.match(endNotification("focus", 3, 4).body, /long break/);
  assert.match(endNotification("focus", 0, 4).body, /short break/);
  assert.equal(endNotification("long_break", 0, 4).title, "Long break over");
});

test("the pending queue dedupes, batches, and keeps whatever failed", async () => {
  const op = (id: string): FocusOp => ({ request_id: id, action: "delete_session", id: `s-${id}` });
  const q = enqueue([op("a")], op("a"), op("b"));
  assert.deepEqual(q.map(o => o.request_id), ["a", "b"]);
  assert.deepEqual(dequeue(q, [op("a")]).map(o => o.request_id), ["b"]);
  const many = Array.from({ length: MAX_BATCH + 5 }, (_, i) => op(`m${i}`));
  const sizes: number[] = [];
  const ok = await flush(many, async batch => { sizes.push(batch.length); return batch.length; });
  assert.deepEqual(sizes, [MAX_BATCH, 5]);
  assert.equal(ok.pending.length, 0);
  let calls = 0;
  const failing = await flush(many, async () => { if (++calls === 2) throw new Error("offline"); return 1; });
  assert.equal(failing.pending.length, 5, "the first batch went through; the rest stay queued");
  assert.deepEqual(parseQueue("not json"), []);
  assert.deepEqual(parseQueue('[{"request_id":"x","action":"delete_session"},{"bad":1}]').length, 1);
});
