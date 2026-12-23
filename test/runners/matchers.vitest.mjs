/**
 * Cross-runner constraint: the harness helpers + matchers work under **vitest**.
 *
 * The library is runner-agnostic (plain functions over the CommonJS dist), so
 * the same `testbudMatchers` object registers via `expect.extend` here exactly
 * as it does under jest (see matchers.jest.cjs). Pure — no model, no claude.
 *
 *   npm run test:vitest
 */
import { test, expect } from "vitest";
import { check, assertChecks } from "../../dist/check.js";
import checksCases from "./checks-cases.cjs";
// Matchers are registered by the `testbud/vitest` entry via setupFiles
// (vitest.config.ts) — this file asserts that wiring works end-to-end.

const result = {
  exitCode: 0,
  stdout: "",
  stderr: "",
  cwd: "/tmp/x",
  turns: 2,
  file: (p) => (p === "DONE" ? "x" : null),
  cleanup: () => {},
};

test("testbudMatchers register and work under vitest", () => {
  expect(result).toHaveCreated("DONE");
  expect(result).not.toHaveCreated("MISSING");
});

test("the check veneer (toPass / toPassAll) works under vitest", () => {
  const trace = {
    toolCalls: [
      {
        name: "Bash",
        input: {},
        resultText: "",
        outcome: { state: "succeeded" },
      },
    ],
    hooks: { observable: true, declared: [], fired: [] },
    output: "done",
    modelRequests: [],
    turns: 1,
    file: () => null,
  };
  expect(trace).toPass(check.tool("Bash"));
  expect(trace).not.toPass(check.tool("Read"));
  expect(trace).toPassAll([check.tool("Bash"), check.output("done")]);
  expect({
    event: "PreToolUse",
    ran: true,
    verdict: "blocked",
    exitCode: 2,
  }).toPass(check.hook("PreToolUse", { blocked: true }));
});

test("plain helpers work under vitest", () => {
  assertChecks(result, [
    check.writes({ include: ["DONE"], none: ["MISSING"] }),
  ]);
});

// The same `check.*` cases node:test and jest run (checks-cases.cjs).
for (const c of checksCases.CASES)
  test(`check.*: ${c.name}`, () => {
    expect(checksCases.verdict(c)).toBeUndefined();
  });
