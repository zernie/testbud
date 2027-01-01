/** The eval consent gate: quota is spent only on a named target, an opt-in or a yes. */
import assert from "node:assert/strict";
import { test } from "vitest";
import { decideRunScripts } from "./eval-consent.js";
import { sidesOf } from "./testing/decision.test-support.js";

const RUNS = { unattended: "run", attended: "run", asked: [] };

const evalEnv = (o: Partial<Parameters<typeof decideRunScripts>[0]> = {}) => ({
  kind: "eval" as const,
  explicitTargets: false,
  matchedCount: 5,
  all: false,
  optedOut: false,
  lockCheck: false,
  ...o,
});

test("decideRunScripts: `test` always runs (free/deterministic), never gated", async () => {
  assert.deepEqual(
    await sidesOf(
      decideRunScripts(evalEnv({ kind: "test", matchedCount: 999 })),
    ),
    RUNS,
  );
});

test("decideRunScripts: explicit targets always run (clear intent)", async () => {
  assert.deepEqual(
    await sidesOf(decideRunScripts(evalEnv({ explicitTargets: true }))),
    RUNS,
  );
});

test("decideRunScripts: --all opts into the whole set with no prompt", async () => {
  assert.deepEqual(
    await sidesOf(decideRunScripts(evalEnv({ all: true }))),
    RUNS,
  );
});

test("decideRunScripts: --yes / --no-interactive runs with nobody there (CI)", async () => {
  assert.deepEqual(
    await sidesOf(decideRunScripts(evalEnv({ optedOut: true }))),
    RUNS,
  );
});

test("decideRunScripts: 0 or 1 discovered eval is bounded → runs, no gate", async () => {
  assert.deepEqual(
    await sidesOf(decideRunScripts(evalEnv({ matchedCount: 0 }))),
    RUNS,
  );
  assert.deepEqual(
    await sidesOf(decideRunScripts(evalEnv({ matchedCount: 1 }))),
    RUNS,
  );
});

test("decideRunScripts: a bare eval over many is asked, and only a yes runs it", async () => {
  const many = decideRunScripts(evalEnv({ matchedCount: 7 }));
  const yes = await sidesOf(many, "y");
  assert.equal(yes.attended, "run");
  assert.equal(yes.asked.length, 1);
  assert.match(yes.asked[0] ?? "", /7 eval file/);
  assert.equal((await sidesOf(many)).attended, "aborted");
  // Guards: a paid eval over the whole tree starting with nobody there to say yes.
  assert.equal(many.unattended, "refused");
});

// Both directions, because either alone is worthless here. The gate exists to
// stop an unbounded fan-out from spending model quota; `--check` cannot spend
// any (decideLock in check mode returns `replay` or `stale`, never `run`), so it
// must pass the gate while a bare run over the same set is still refused.
//
// This is the case CI met on 2026-09-09: the `eval-check` step had never once
// executed, because with no lock committed anywhere `eval --check` returned
// early on `anyLocksCommitted`. The first commit of a lock reached this gate and
// was refused exit 2 — a step that had been green only because it never ran.
test("decideRunScripts: --check verifies locks, so it is NOT quota-gated", async () => {
  const check = decideRunScripts(
    evalEnv({ matchedCount: 23, lockCheck: true }),
  );
  assert.deepEqual(await sidesOf(check), RUNS);
});

test("decideRunScripts: the same set WITHOUT --check is still refused", () => {
  assert.equal(
    decideRunScripts(evalEnv({ matchedCount: 23 })).unattended,
    "refused",
  );
});
