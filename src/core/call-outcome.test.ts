/** The one reader of a call's outcome: strict, so an old-shape trace is refused, not misread. */
import { expect, test } from "vitest";

import {
  callOutcome,
  CallOutcomeError,
  callSucceeded,
  type CallOutcome,
} from "./call-outcome.js";

const STATES: readonly CallOutcome[] = [
  { state: "succeeded" },
  { state: "failed" },
  { state: "denied" },
  { state: "unknown", why: "w" },
];

test("each outcome is read as written, and only one is a success", () => {
  expect(STATES.map((outcome) => callOutcome({ outcome }))).toEqual(STATES);
  // Guards (P0): a refused or unsettled call never counts as one that ran.
  expect(STATES.map((outcome) => callSucceeded({ outcome }))).toEqual([
    true,
    false,
    false,
    false,
  ]);
});

test("a trace in the old shape throws, naming the call and the new field", () => {
  const old = { name: "Bash", isError: true };
  const fire = { id: "p:a", isError: false };
  // Guards (P0): a JavaScript trace that still sends `isError` is never read as a success.
  expect(() => callOutcome(old)).toThrow(CallOutcomeError);
  expect(() => callOutcome(old)).toThrow(
    /"Bash".*`outcome` replaced `isError`/,
  );
  expect(() => callOutcome(fire)).toThrow(/"p:a"/);
  expect(() => callOutcome({})).toThrow(/"\?"/);
  // Guards: a state no release knows is refused too.
  const later = { name: "Bash", outcome: { state: "later" } } as const;
  // @ts-expect-error -- only an untyped trace can hold one.
  expect(() => callOutcome(later)).toThrow(CallOutcomeError);
});
