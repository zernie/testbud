/**
 * `testbud eval` on a file of several evals (`./eval-file-run.ts`): which run,
 * how the file ends when they end differently, and which locks they keep.
 * The CLI cases run the built CLI on a fake agent binary, calling no model.
 */
import { fakeHarness } from "./core/eval-kit/fake-run.test-support.js";
import { afterAll, describe, expect, test } from "vitest";

import { defineEval } from "./eval-define.js";
import { chosenOf } from "./eval-chosen.js";
import { fileEnd, summaryLines } from "./eval-file-run.js";
import type { EvalOutcome } from "./eval-outcome.js";
import { definitionIn } from "./eval.test-support.js";
import {
  EvalProjects,
  evalText,
  IMPORTS,
  type Ran,
} from "./eval-project.test-support.js";

const PASSED: EvalOutcome = { kind: "passed", report: {} };
const MEASURED: EvalOutcome = { kind: "measured", report: {} };
const FAILED: EvalOutcome = {
  kind: "failed",
  code: 1,
  message: "",
  report: {},
};
const LOST: EvalOutcome = { kind: "incomplete", message: "", report: {} };
const NO_ANSWER: EvalOutcome = {
  kind: "inconclusive",
  message: "",
  report: {},
};
const SKIPPED: EvalOutcome = { kind: "skipped", reason: "" };
const REFUSED: EvalOutcome = { kind: "refused", message: "" };

describe("how a file ends", () => {
  test.each([
    ["a failure under lost evidence", [LOST, FAILED, PASSED], { code: 1 }],
    ["a refusal beside a pass", [PASSED, REFUSED], { code: 1 }],
    [
      "lost evidence under a pass",
      [PASSED, LOST],
      { code: 3, end: "incomplete" },
    ],
    ["both unjudged", [NO_ANSWER, LOST], { code: 3, end: "incomplete" }],
    ["no answer", [PASSED, NO_ANSWER], { code: 3, end: "inconclusive" }],
    ["a pass beside an ungated one", [PASSED, MEASURED], { code: 0 }],
    ["all ungated", [MEASURED, SKIPPED], { code: 0, end: "measured" }],
    ["a pass beside a skip", [SKIPPED, PASSED], { code: 0 }],
    ["all skipped", [SKIPPED, SKIPPED], { code: 77 }],
  ] as const)("%s", (_name, outcomes, end) => {
    // Guards (P0): one eval never hides that another failed or was lost.
    expect(fileEnd(outcomes)).toEqual(end);
  });

  test("the summary names every eval, and is silent for one", () => {
    const ends = [
      { label: "x.eval.mjs::a", outcome: PASSED },
      { label: "x.eval.mjs::b", outcome: LOST },
    ];
    const lines = summaryLines(ends).join("\n");
    expect(lines).toMatch(
      /passed: x\.eval\.mjs::a[^]*incomplete[^\n]*: x\.eval\.mjs::b/u,
    );
    expect(summaryLines(ends.slice(0, 1))).toEqual([]);
  });
});

const whyOf = (...args: Parameters<typeof chosenOf>): string => {
  const choice = chosenOf(...args);
  return choice.kind === "refused" ? choice.why : "";
};

test("picking from a file that holds one eval, or not that one, says what it holds", () => {
  const def = definitionIn(
    defineEval({
      cases: () => [1],
      trials: 1,
      task: () => ({ prompt: "x" }),
      score: () => 1,
      report: () => ({}),
    }),
  );
  expect(whyOf({ kind: "lone", def }, [{ name: "tdd" }])).toMatch(
    /holds one eval, with no name: run it without `::tdd`/u,
  );
  const named = { kind: "named", evals: [{ key: "a", def }] } as const;
  expect(whyOf(named, [{ name: "b" }])).toBe(
    'the file has no eval "b": it has a',
  );
  expect(whyOf(named, [{ name: "a", target: "x" }])).toBe(
    '"a" has no targets: run it without `::x`',
  );
  const on = (key: string) => ({
    key,
    def: { ...def, targets: { x: { harness: fakeHarness() } } },
  });
  const two = { kind: "named", evals: [on("a"), on("b")] } as const;
  // Guards (P1): a right target on one eval never hides a wrong one on the next,
  // which would run nothing of that eval and say nothing.
  expect(
    whyOf(two, [
      { name: "a", target: "x" },
      { name: "b", target: "typo" },
    ]),
  ).toBe('"b" has no target "typo": it has x');
});

const projects = new EvalProjects();
afterAll(() => {
  projects.remove();
});

/** An eval file of named evals, each by the source of its expression. */
const fileOf = (evals: Readonly<Record<string, string>>): string =>
  `${IMPORTS}export default {\n${Object.entries(evals)
    .map(([k, e]) => `${k}: ${e},\n`)
    .join("")}};\n`;

const FAILS = evalText({ assert: "(r) => r.rate.atMost(0)" });
const LOCKS = ".testbud/eval-locks";

const ends = (r: Ran, code: number): string => {
  expect(r.code, r.out).toBe(code);
  return r.out;
};

describe("through the CLI", () => {
  test("every eval of a file runs, and one that fails stops none of the others", async () => {
    const p = projects.project({
      "x.eval.mjs": fileOf({ bad: FAILS, good: evalText() }),
    });
    projects.agentRuns();
    const out = ends(await p.run("eval", "x.eval.mjs"), 1);
    // Guards (P0): the failure of the first eval neither hides nor skips the second.
    expect(projects.agentRuns()).toBe(2);
    expect(out).toContain("✗ failed: x.eval.mjs::bad");
    expect(out).toContain("✓ passed: x.eval.mjs::good");
  });

  test("file::name runs that eval alone", async () => {
    const p = projects.project({
      "x.eval.mjs": fileOf({ bad: FAILS, good: evalText() }),
    });
    projects.agentRuns();
    ends(await p.run("eval", "x.eval.mjs::good"), 0);
    expect(projects.agentRuns()).toBe(1);
    const unknown = await p.run("eval", "x.eval.mjs::nope");
    expect(ends(unknown, 1)).toContain('has no eval "nope": it has bad, good');
    // Guards: a target that names nothing ends before anything runs.
    expect(ends(await p.run("eval", "gone.mjs::a"), 2)).toMatch(
      /"gone\.mjs" is not a file/u,
    );
    expect(projects.agentRuns()).toBe(0);
  });

  test("a declared eval nobody exports is refused, on its line; a shared module's own is not", async () => {
    const stray = `${IMPORTS}import "./shared.mjs";\nconst lost = ${evalText()};\nexport default { a: ${evalText()} };\n`;
    const p = projects.project({
      "shared.mjs": `${IMPORTS}const own = ${evalText()};\n`,
      "x.eval.mjs": stray,
      "y.eval.mjs": stray
        .replace("const lost =", "export const a =")
        .replace(`{ a: ${evalText()} }`, "{ a }"),
    });
    projects.agentRuns();
    expect(ends(await p.run("eval", "x.eval.mjs"), 1)).toMatch(
      /an eval declared on line 3 is not exported/u,
    );
    expect(projects.agentRuns()).toBe(0);
    ends(await p.run("eval", "y.eval.mjs"), 0);
  });
});

describe("the locks of a file's evals", () => {
  test("each named eval keeps its own lock, a lone one the lock it always had", async () => {
    const p = projects.project({
      "evals/x.eval.mjs": fileOf({ a: evalText(), b: evalText() }),
      "evals/y.eval.mjs": `${IMPORTS}export default ${evalText()};\n`,
    });
    ends(
      await p.run("eval", "--update", "evals/x.eval.mjs", "evals/y.eval.mjs"),
      0,
    );
    expect(p.has(`${LOCKS}/evals/x.eval.mjs/a.lock.json`)).toBe(true);
    expect(p.has(`${LOCKS}/evals/x.eval.mjs/b.lock.json`)).toBe(true);
    // Guards: the path of a lock already committed never moves.
    expect(p.has(`${LOCKS}/evals-y-eval-mjs.lock.json`)).toBe(true);
    projects.agentRuns();
    ends(await p.run("eval", "--check", "evals/*.eval.mjs"), 0);
    expect(projects.agentRuns()).toBe(0);
  });

  test("--check fails on an eval with no lock and still checks the others", async () => {
    const p = projects.project({ "x.eval.mjs": fileOf({ a: evalText() }) });
    ends(await p.run("eval", "--update", "x.eval.mjs"), 0);
    p.write({ "x.eval.mjs": fileOf({ b: evalText(), a: evalText() }) });
    const out = ends(await p.run("eval", "--check", "x.eval.mjs"), 1);
    expect(out).toContain('eval lock missing for "x.eval.mjs::b"');
    expect(out).toContain("passed: x.eval.mjs::a");
  });

  test("a lock no eval claims is named, and fails nothing", async () => {
    const p = projects.project({
      "x.eval.mjs": fileOf({ a: evalText(), b: evalText() }),
      "y.eval.mjs": fileOf({ c: evalText() }),
    });
    ends(await p.run("eval", "--update", "x.eval.mjs", "y.eval.mjs"), 0);
    const moved = projects.copy(p, {
      "x.eval.mjs": fileOf({ a: evalText() }),
      "z.eval.mjs": p.read("y.eval.mjs"),
    });
    moved.remove("y.eval.mjs");
    const out = ends(await moved.run("eval", "--check", "x.eval.mjs"), 0);
    expect(out).toMatch(/b\.lock\.json.*x\.eval\.mjs has no eval "b"/u);
    expect(out).toMatch(/c\.lock\.json.*there is no y\.eval\.mjs/u);
  });
});
