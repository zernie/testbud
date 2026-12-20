/**
 * Tests for `src/eval-outcome.ts`: the note `testbud eval` prints for files
 * whose evidence was lost, named apart from a failed claim, and how a thrown
 * `assert` ends a run.
 */
import { test } from "vitest";
import assert from "node:assert/strict";

import {
  exitCodeOf,
  failingEnd,
  incompleteNote,
  INCOMPLETE_EXIT_CODE,
  thrownOutcome,
} from "./eval-outcome.js";
import { CannotTellError } from "./core/cannot-tell-error.js";

test("incompleteNote names only the files that exited incomplete", () => {
  const note = incompleteNote([
    { file: "lost.eval.ts", code: INCOMPLETE_EXIT_CODE },
    { file: "false.eval.ts", code: 1 },
    { file: "ok.eval.ts", code: 0 },
  ]);
  // Guards: an outage is named on its own line, and a false claim is never folded into it (#1268).
  assert.equal(note.length, 1);
  assert.match(note.join(""), /lost\.eval\.ts/);
  assert.doesNotMatch(note.join(""), /false\.eval\.ts|ok\.eval\.ts/);
});

test("incompleteNote is silent when no file exited incomplete", () => {
  // Guards: a run with no lost evidence prints no incomplete line.
  assert.deepEqual(
    incompleteNote([
      { file: "false.eval.ts", code: 1 },
      { file: "skip.eval.ts", code: 77 },
    ]),
    [],
  );
});

test("failingEnd: lost evidence alone ends the verb incomplete", () => {
  // Guards: `testbud eval` exits 3, not 1, when every failing file only lost its evidence.
  assert.equal(
    failingEnd([
      { status: "fail", code: INCOMPLETE_EXIT_CODE },
      { status: "pass", code: 0 },
    ]),
    "incomplete",
  );
});

test("failingEnd: a false claim outranks lost evidence", () => {
  // Guards: an exit 3 never hides a failed claim beside it.
  assert.equal(
    failingEnd([
      { status: "fail", code: INCOMPLETE_EXIT_CODE },
      { status: "fail", code: 1 },
    ]),
    "claim",
  );
});

test("failingEnd: nothing failing is none, a skip included", () => {
  // Guards: a passing or skipped run is not read as incomplete.
  assert.equal(
    failingEnd([
      { status: "pass", code: 0 },
      { status: "skip", code: 77 },
    ]),
    "none",
  );
});

test("an `assert` that cannot tell ends incomplete, exit 3, not a failed claim", () => {
  const cannotTell = new CannotTellError([
    { verdict: "unknown", message: "no verdict", harness: "judge", why: "x" },
  ]);
  const end = thrownOutcome(cannotTell, "t.eval.mjs", undefined);
  // Guards (P1): "cannot tell" judged no claim: exit 3, never the exit 1 of a false one.
  assert.equal(end.kind, "incomplete");
  assert.equal(exitCodeOf(end), INCOMPLETE_EXIT_CODE);
});

test("an `assert` that throws anything else is a failed claim, exit 1", () => {
  const end = thrownOutcome(new Error("rate too low"), "t.eval.mjs", undefined);
  // Guards: an ordinary throw stays a failed claim, never softened to incomplete.
  assert.equal(end.kind, "failed");
  assert.equal(exitCodeOf(end), 1);
});

test("exitCodeOf throws on an ending from a later release", () => {
  // Guards: an outcome this release does not know never gets an exit code by guess.
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the arm's whole point is that the type refuses this value.
  const later: never = { kind: "~future" } as never;
  assert.throws(() => exitCodeOf(later), /upgrade testbud/);
});
