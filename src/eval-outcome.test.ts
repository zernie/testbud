/**
 * Tests for `src/eval-outcome.ts`: the note `testbud eval` prints for files
 * whose evidence was lost, named apart from a failed claim.
 */
import { test } from "vitest";
import assert from "node:assert/strict";

import {
  errorText,
  exitCodeOf,
  failingEnd,
  incompleteNote,
  INCOMPLETE_EXIT_CODE,
} from "./eval-outcome.js";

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

test("exitCodeOf throws on an ending from a later release", () => {
  // Guards: an outcome this release does not know never gets an exit code by guess.
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the arm's whole point is that the type refuses this value.
  const later: never = { kind: "~future" } as never;
  assert.throws(() => exitCodeOf(later), /upgrade testbud/);
});

test("exitCodeOf: a skip exits 77, a refusal 1, and only a pass or a measurement 0", () => {
  // Guards: a skipped or refused eval never reads as a green one in CI.
  assert.equal(exitCodeOf({ kind: "skipped", reason: "r" }), 77);
  assert.equal(exitCodeOf({ kind: "refused", message: "m" }), 1);
  assert.equal(
    exitCodeOf({ kind: "incomplete", message: "m" }),
    INCOMPLETE_EXIT_CODE,
  );
});

test("errorText reads a thrown value that is no error", () => {
  assert.equal(errorText("a string"), "a string");
  const noStack = new Error("only a message");
  delete noStack.stack;
  assert.equal(errorText(noStack), "only a message");
});
