/** The eval consent gate: quota is spent only on a named target, an opt-in or a yes. */
import assert from "node:assert/strict";
import { test } from "vitest";
import { NOBODY, type Person } from "./core/audience.js";
import { decideRunScripts } from "./eval-consent.js";

const person: Person = { kind: "person", ask: () => Promise.resolve("") };

const evalEnv = (o: Partial<Parameters<typeof decideRunScripts>[0]> = {}) => ({
  kind: "eval" as const,
  explicitTargets: false,
  matchedCount: 5,
  audience: NOBODY,
  all: false,
  optedOut: false,
  lockCheck: false,
  ...o,
});

test("decideRunScripts: `test` always runs (free/deterministic), never gated", () => {
  assert.deepEqual(
    decideRunScripts(evalEnv({ kind: "test", matchedCount: 999 })),
    { kind: "run" },
  );
});

test("decideRunScripts: explicit targets always run (clear intent)", () => {
  assert.deepEqual(decideRunScripts(evalEnv({ explicitTargets: true })), {
    kind: "run",
  });
});

test("decideRunScripts: --all opts into the whole set with no prompt", () => {
  assert.deepEqual(decideRunScripts(evalEnv({ all: true })), { kind: "run" });
});

test("decideRunScripts: --yes / --no-interactive runs with nobody there (CI)", () => {
  assert.deepEqual(decideRunScripts(evalEnv({ optedOut: true })), {
    kind: "run",
  });
});

test("decideRunScripts: 0 or 1 discovered eval is bounded → runs, no gate", () => {
  assert.deepEqual(decideRunScripts(evalEnv({ matchedCount: 0 })), {
    kind: "run",
  });
  assert.deepEqual(decideRunScripts(evalEnv({ matchedCount: 1 })), {
    kind: "run",
  });
});

test("decideRunScripts: bare eval over many, headless → REFUSE (the footgun)", () => {
  assert.deepEqual(decideRunScripts(evalEnv({ matchedCount: 7 })), {
    kind: "refuse",
    count: 7,
  });
});

test("decideRunScripts: bare eval over many, at a TTY → CONFIRM", () => {
  assert.deepEqual(
    decideRunScripts(evalEnv({ matchedCount: 7, audience: person })),
    {
      kind: "confirm",
      count: 7,
      person,
    },
  );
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
test("decideRunScripts: --check verifies locks, so it is NOT quota-gated", () => {
  assert.deepEqual(
    decideRunScripts(evalEnv({ matchedCount: 23, lockCheck: true })),
    { kind: "run" },
  );
});

test("decideRunScripts: the same set WITHOUT --check is still refused", () => {
  assert.deepEqual(decideRunScripts(evalEnv({ matchedCount: 23 })), {
    kind: "refuse",
    count: 23,
  });
});
