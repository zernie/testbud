/**
 * The assertions given an eval's run, or a check that answers later: they
 * cannot wait, so each refuses instead of reading a promise as a pass.
 */
import { test } from "vitest";
import assert from "node:assert/strict";

import { seal } from "./core/future.js";
import { assertChecks, CannotTellError, check, type Check } from "./check.js";
import { fakeRun } from "./core/eval-kit/fake.js";
import { testbudMatchers } from "./harness-assert.js";
import type { HarnessTestResult, HarnessTestSubject } from "./harness-test.js";

const NONE = { observable: true, items: [] } as const;

/** A harness test's result in which nothing happened. */
const EMPTY = seal<HarnessTestResult>({
  exitCode: 0,
  stdout: "",
  stderr: "",
  cwd: "/tmp/x",
  home: "/tmp/x-home",
  subject: seal<HarnessTestSubject>({ digest: "", extensions: [] }),
  loaded: { plugins: NONE, skills: NONE, agents: NONE },
  turns: 1,
  replies: NONE,
  toolCalls: [],
  hooks: { observable: true, declared: [], fired: [] },
  output: "",
  modelRequests: [],
  file: () => null,
  cleanup: () => undefined,
  [Symbol.asyncDispose]: () => Promise.resolve(),
});

test("toHaveCreated throws where a file's absence is not known, so neither form is green", () => {
  const unreadable: HarnessTestResult = {
    ...EMPTY,
    file: () => {
      throw Object.assign(new Error("EISDIR: is a directory"), {
        code: "EISDIR",
      });
    },
  };
  // Guards (P0): "could not read it" as "absent" made `.not.toHaveCreated` pass.
  assert.throws(
    () => testbudMatchers.toHaveCreated(unreadable, "dir"),
    CannotTellError,
  );
  // Guards (P0): an eval's run answers through a promise, which is never null.
  assert.throws(
    // @ts-expect-error -- what a JavaScript eval can hand it
    () => testbudMatchers.toHaveCreated(fakeRun(), "a.txt"),
    /toHaveCreated reads a harness test's result/,
  );
});

test("an assertion refuses a check that answers through a promise", () => {
  const later = check.writes({ include: ["a.txt"] });
  // What a JavaScript caller can do: the types refuse a run there.
  const pending: Check<object> = {
    kind: later.kind,
    // @ts-expect-error -- the answer arrives later
    eval: () => later.eval(fakeRun()),
    toJSON: () => later.toJSON(),
  };
  // Guards (P0): a promise has no verdict, so no failure was found in it.
  for (const assertion of [
    () => {
      assertChecks({}, [pending]);
    },
    () => testbudMatchers.toPass({}, pending),
    () => testbudMatchers.toPassAll({}, [pending]),
  ])
    assert.throws(assertion, /check\.writes answers through a Promise/);
});
