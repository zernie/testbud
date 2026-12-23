/**
 * Tests for `src/eval-outcome.ts`: the notes `testbud eval` prints for files
 * that judged no claim, named apart from a failed claim and by reason.
 */
import { test } from "vitest";
import assert from "node:assert/strict";

import {
  errorText,
  exitCodeOf,
  failingEnd,
  INCOMPLETE_EXIT_CODE,
  unjudgedNotes,
} from "./eval-outcome.js";

test("unjudgedNotes names only the files that exited incomplete", () => {
  const note = unjudgedNotes([
    { file: "lost.eval.ts", code: INCOMPLETE_EXIT_CODE },
    { file: "false.eval.ts", code: 1 },
    { file: "ok.eval.ts", code: 0 },
  ]);
  // Guards: an outage is named on its own line, and a false claim is never folded into it (#1268).
  assert.equal(note.length, 1);
  assert.match(note.join(""), /lost\.eval\.ts/);
  assert.doesNotMatch(note.join(""), /false\.eval\.ts|ok\.eval\.ts/);
});

test("unjudgedNotes says lost runs and no answer apart", () => {
  const [lost, tie, ...more] = unjudgedNotes([
    { file: "tie.eval.ts", code: INCOMPLETE_EXIT_CODE, end: "inconclusive" },
    { file: "lost.eval.ts", code: INCOMPLETE_EXIT_CODE, end: "incomplete" },
  ]);
  // Guards (#1389): a file whose runs are all there is never said to have lost
  // some, which sends its reader to run the same thing again.
  assert.match(lost ?? "", /incomplete.*lost\.eval\.ts.*lost beyond/);
  assert.match(tie ?? "", /inconclusive.*tie\.eval\.ts/);
  assert.doesNotMatch(tie ?? "", /lost/);
  assert.deepEqual(more, []);
});

test("unjudgedNotes is silent when every file judged its claims", () => {
  // Guards: a run with no lost evidence prints no such line.
  assert.deepEqual(
    unjudgedNotes([
      { file: "false.eval.ts", code: 1 },
      { file: "skip.eval.ts", code: 77 },
    ]),
    [],
  );
});

test("failingEnd: an unjudged claim alone ends the verb unjudged", () => {
  // Guards: `testbud eval` exits 3, not 1, when no failing file judged a claim false.
  assert.equal(
    failingEnd([
      { status: "fail", code: INCOMPLETE_EXIT_CODE },
      { status: "pass", code: 0 },
    ]),
    "unjudged",
  );
});

test("failingEnd: a false claim outranks an unjudged one", () => {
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
  // Guards: a passing or skipped run is not read as unjudged.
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
    exitCodeOf({ kind: "incomplete", message: "m", report: undefined }),
    INCOMPLETE_EXIT_CODE,
  );
  assert.equal(
    exitCodeOf({ kind: "inconclusive", message: "m", report: {} }),
    INCOMPLETE_EXIT_CODE,
  );
});

test("errorText reads a thrown value that is no error", () => {
  assert.equal(errorText("a string"), "a string");
  const noStack = new Error("only a message");
  delete noStack.stack;
  assert.equal(errorText(noStack), "only a message");
});
