/**
 * Cross-runner constraint: the harness helpers + matchers work under **jest**.
 *
 * Same `testbudMatchers` object as the vitest test — proving the integration is
 * genuinely runner-agnostic. testbud is an ES module package; jest requires its
 * CommonJS copies through package.json `exports`, by package name, as a user
 * would (no ESM flags, no babel — see jest.config.cjs `transform: {}`). Pure — no
 * model, no claude.
 *
 *   npm run test:jest
 */
const { check, assertChecks } = require("testbud");
const checksCases = require("./checks-cases.cjs");
// Matchers are registered by the `testbud/jest` entry via setupFilesAfterEnv
// (jest.config.cjs) — this file asserts that wiring works end-to-end.

const result = {
  exitCode: 0,
  stdout: "",
  stderr: "",
  cwd: "/tmp/x",
  turns: 2,
  file: (p) => (p === "DONE" ? "x" : null),
  cleanup: () => {},
};

test("testbudMatchers register and work under jest", () => {
  expect(result).toHaveCreated("DONE");
  expect(result).not.toHaveCreated("MISSING");
});

test("the check veneer (toPass / toPassAll) works under jest", () => {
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

test("plain helpers work under jest", () => {
  assertChecks(result, [
    check.writes({ include: ["DONE"], none: ["MISSING"] }),
  ]);
});

// The same `check.*` cases node:test and vitest run (checks-cases.cjs).
for (const c of checksCases.CASES)
  test(`check.*: ${c.name}`, () => {
    expect(checksCases.verdict(c)).toBeUndefined();
  });
