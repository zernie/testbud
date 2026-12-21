/**
 * The deny hook's list file (`./intercept-list.ts`): read strictly, and its
 * decision fails CLOSED, where the older env path is tolerant: a decision the
 * hook cannot make denies the call. Pure, model-free.
 */
import { test } from "vitest";
import assert from "node:assert/strict";

import {
  decidedOrDenied,
  interceptListDecision,
  parseInterceptList,
} from "./intercept-list.js";
import { serializeIntercepts } from "./tool-intercept.js";

const LIST = serializeIntercepts([
  { tool: "Bash", when: { command: /git push/ }, denyReason: "no pushes" },
]);
const event = (tool: string, input: unknown): string =>
  JSON.stringify({
    hook_event_name: "PreToolUse",
    tool_name: tool,
    tool_input: input,
  });

test("interceptListDecision(): denies a match and lets the rest run, by the list file", () => {
  const read = { kind: "read", text: LIST } as const;
  // Guards: silent on correct before the fail-closed cases below.
  assert.deepEqual(
    interceptListDecision(event("Bash", { command: "git push origin" }), read),
    { intercept: true, denyReason: "no pushes" },
  );
  assert.deepEqual(
    interceptListDecision(event("Bash", { command: "ls" }), read),
    { intercept: false },
  );
  assert.deepEqual(interceptListDecision(event("Read", {}), read), {
    intercept: false,
  });
});

test("interceptListDecision(): a list or an event it cannot read DENIES (fail closed)", () => {
  const push = event("Bash", { command: "git push" });
  const cases: readonly [string, Parameters<typeof interceptListDecision>][] = [
    ["an unreadable list", [push, { kind: "unreadable", why: "ENOENT" }]],
    ["a list that is not JSON", [push, { kind: "read", text: "{" }]],
    ["a list that is not a list", [push, { kind: "read", text: "{}" }]],
    [
      "a list with a broken entry",
      [push, { kind: "read", text: JSON.stringify([{ tool: 3 }]) }],
    ],
    ["an event that is not JSON", ["not json", { kind: "read", text: LIST }]],
    [
      "an event with no tool name",
      [JSON.stringify({ tool_input: {} }), { kind: "read", text: LIST }],
    ],
  ];
  for (const [what, args] of cases) {
    // Guards (P1): the env path returns intercept:false here, so the tool would run.
    assert.equal(interceptListDecision(...args).intercept, true, what);
  }
});

test("parseInterceptList(): strict where parseIntercepts is tolerant", () => {
  // Guards: a RegExp `when` survives the file, as it does the env.
  const read = parseInterceptList(LIST);
  const when = "why" in read ? undefined : read[0]?.when?.["command"];
  assert.ok(when instanceof RegExp && when.test("git push"));
  // Guards: one bad entry makes the list unreadable rather than shorter.
  for (const bad of [
    [{ tool: "" }],
    [{ tool: "Bash", denyReason: 1 }],
    [{ tool: "Bash", when: { a: null } }],
    [{ tool: "Bash", when: { a: { re: "(", flags: "" } } }],
    [{ tool: "Bash", when: [] }],
  ]) {
    assert.ok(
      "why" in parseInterceptList(JSON.stringify(bad)),
      JSON.stringify(bad),
    );
  }
});

test("decidedOrDenied(): a decision that throws DENIES (the hook's own crash fails closed)", () => {
  const crashed = decidedOrDenied(() => {
    throw new Error("boom");
  });
  // Guards (P1): a crash that exited anything but the block code would run the tool.
  assert.equal(crashed.intercept, true);
  // Guards: silent on correct: a decision that returns is passed through.
  assert.deepEqual(
    decidedOrDenied(() => ({ intercept: false })),
    { intercept: false },
  );
});
