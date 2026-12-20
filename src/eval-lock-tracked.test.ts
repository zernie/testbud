/**
 * The tracked half of an eval lock: drift turns only a replay stale and names
 * what moved, a tracked lock with no tracking context is stale, `lock.env`
 * parsing, a `tracked` field a lock's version cannot carry, and the notes a
 * replay prints.
 */
import { test } from "vitest";
import assert from "node:assert/strict";

import { buildLock, type EvalLock, type LockDecision } from "./eval-lock.js";
import {
  declaredEnvOf,
  replayNotes,
  staleOnDrift,
  trackedDrift,
  trackedOf,
} from "./eval-lock-tracked.js";
import type { LockTracking, TrackedInputs } from "./core/eval-tracked.js";

const TRACKED: TrackedInputs = {
  code: { "x.eval.mjs": "a1" },
  reads: { "data.json": "b2" },
  env: { THRESHOLD: "c3" },
  envUnlocked: ["OTHER"],
  imports: [],
  unresolved: [],
  absent: [],
  envEnumerated: false,
};

function trackedLock(): EvalLock {
  return buildLock({
    served: [],
    name: "t",
    inputsHash: "H",
    specHash: "S",
    model: "claude-sonnet-4-6",
    harnessVersionKey: "2.1",
    evalApiVersion: 1,
    builtAt: "2026-12-15T00:00:00.000Z",
    report: { rate: 1 },
    tracked: TRACKED,
  });
}

const tracking = (drift: readonly string[]): LockTracking => ({
  readiness: () => ({ kind: "ready" }),
  record: () => ({ tracked: TRACKED, notes: [] }),
  drift: () => drift,
});

const replay: LockDecision = { kind: "replay", report: { rate: 1 } };

test("staleOnDrift: a replay with drift is stale and names the input", () => {
  const d = staleOnDrift(replay, "e", () => ["code lib/a.mjs: changed"]);
  assert.equal(d.kind, "stale");
  assert.ok(d.kind === "stale" && d.reason.includes("lib/a.mjs"));
  assert.deepEqual(
    staleOnDrift(replay, "e", () => []),
    replay,
  );
});

test("staleOnDrift: a run or stale decision never asks for drift", () => {
  const never = (): readonly string[] => assert.fail("drift computed");
  const run: LockDecision = { kind: "run" };
  assert.deepEqual(staleOnDrift(run, "e", never), run);
});

test("trackedDrift: an untracked lock has none, and a tracked one without tracking is stale", () => {
  const lock = trackedLock();
  assert.deepEqual(trackedDrift(null, tracking(["x"]), []), []);
  assert.deepEqual(
    trackedDrift({ ...lock, tracked: undefined }, tracking(["x"]), []),
    [],
  );
  assert.deepEqual(trackedDrift(lock, tracking(["x"]), []), ["x"]);
  assert.equal(trackedDrift(lock, undefined, []).length, 1);
});

test("declaredEnvOf: absent is none, a name list is sorted, anything else throws", () => {
  assert.deepEqual(declaredEnvOf(undefined), []);
  assert.deepEqual(declaredEnvOf(["B", "A"]), ["A", "B"]);
  assert.throws(() => declaredEnvOf("A"));
  assert.throws(() => declaredEnvOf([""]));
});

test("replayNotes: an untracked lock gets one note, a tracked one a note per unlocked env name", () => {
  const lock = trackedLock();
  assert.equal(replayNotes("t", { ...lock, tracked: undefined }).length, 1);
  const notes = replayNotes("t", lock);
  assert.equal(notes.length, 1);
  assert.ok(notes[0]?.includes("OTHER"));
  assert.deepEqual(
    replayNotes("t", { ...lock, tracked: { ...TRACKED, envUnlocked: [] } }),
    [],
  );
});

test("a `tracked` field is refused on a version 1 lock and when malformed", () => {
  // Guards: a v1 lock with a hand-added `tracked` is never read as tracked, nor ignored silently.
  assert.throws(() => trackedOf("l.json", false, TRACKED), /version 1/);
  assert.throws(() => trackedOf("l.json", true, { code: 1 }), /malformed/);
  assert.equal(trackedOf("l.json", false, undefined), undefined);
  assert.deepEqual(trackedOf("l.json", true, TRACKED), TRACKED);
});
