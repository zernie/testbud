/**
 * The output-style arms are `abTest` arms: they type-check as `AbArm`s in an
 * `abTest` call, abTest's strict arm parser accepts them, and a run of the eval
 * sends each arm's style files and settings in its request. A harness with no
 * output styles gets no arms. No harness binary, no model: the free delivery
 * run is covered by the Claude Code adapter's own test.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import { abTest } from "./core/eval-kit/ab-test.js";
import type { AbArm } from "./core/eval-kit/arm.js";
import { runKitEval } from "./core/eval-kit/engine.js";
import {
  fakeIo,
  fakePort,
  fakeRun,
} from "./core/eval-kit/fake-run.test-support.js";
import type { PlannedRequest } from "./core/eval-kit/planned-request.js";
import { defineEval } from "./eval-define.js";
import { definitionIn } from "./eval.test-support.js";
import { styleArms, type StyleArms } from "./output-style-arms.js";
import { suite } from "./testing/harnesses.test-support.js";

const STYLE = resolve("test/fixtures/output-styles/status-footer.md");
const PROMPT = "summarise README.md";

/** An abTest over the style arms: one case, the style against no style. */
const styleAb = (arms: StyleArms) =>
  abTest({
    cases: () => [{ prompt: PROMPT }],
    arms,
    task: (c) => ({ prompt: c.prompt }),
    score: (run) => ({ footer: run.output.includes("**Status**") }),
    baseline: "without",
    treatment: "with",
    better: { footer: "higher" },
  });

function typedAsAbArms(adapter: HarnessAdapter): void {
  const arms = styleArms(STYLE, adapter);
  // Guards: each arm is an AbArm; `tsc --noEmit` fails if the type drifts from it.
  const pair = [arms.with, arms.without] satisfies readonly AbArm[];
  expect(pair).toHaveLength(2);
  // Guards: the arm names are the record's keys, so a misspelt baseline does not compile.
  expect(() =>
    abTest({
      cases: () => [{ prompt: PROMPT }],
      arms,
      task: (c) => ({ prompt: c.prompt }),
      score: () => ({ footer: true }),
      // @ts-expect-error -- "off" is not one of the arms
      baseline: "off",
      treatment: "with",
      better: { footer: "higher" },
    }),
  ).toThrow(TypeError);
}

function acceptedByAbTest(adapter: HarnessAdapter): void {
  const arms = styleArms(STYLE, adapter);
  // Guards: an arm field abTest does not know is refused at the call, so this throws if one creeps in.
  expect(() => styleAb(arms)).not.toThrow();
  // Guards: the arms spread beside an arm of the caller's.
  expect(() =>
    abTest({
      cases: () => [{ prompt: PROMPT }],
      arms: { ...arms, cheap: { ...arms.with, model: "haiku" } },
      task: (c) => ({ prompt: c.prompt }),
      score: () => ({ footer: true }),
      baseline: "with",
      treatment: "cheap",
      better: { footer: "higher" },
    }),
  ).not.toThrow();
}

/** The files a request writes into its project. */
const filesOf = (r: PlannedRequest): readonly (readonly [string, string])[] =>
  Object.entries(r.project?.files ?? {});

async function eachArmsRequest(adapter: HarnessAdapter): Promise<void> {
  const rules = adapter.layout.outputStyles;
  if (rules === undefined) throw new Error("this harness has output styles");
  const port = { ...fakePort(() => fakeRun("ok")), harness: adapter.name };
  const def = definitionIn(
    defineEval({ ...styleAb(styleArms(STYLE, adapter)), trials: 1 }),
  );
  await runKitEval(def, { port, io: fakeIo() });
  const withRuns = port.ran.filter((r) => filesOf(r).length > 0);
  const withoutRuns = port.ran.filter((r) => filesOf(r).length === 0);
  // Guards: the with arm carries the file, at the harness's style folder, and
  // selects it by the name IN the file.
  expect(withRuns).toHaveLength(1);
  const files = withRuns.flatMap(filesOf);
  expect(files.map(([, text]) => text)).toEqual([readFileSync(STYLE, "utf-8")]);
  expect(files[0]?.[0].endsWith("output-styles/status-footer.md")).toBe(true);
  expect(withRuns.map((r) => [r.prompt, r.settings])).toEqual([
    [PROMPT, rules.select("Status Footer")],
  ]);
  // Guards: the without arm carries no file and switches every style off, so
  // a style the user set for all projects cannot load in both arms.
  expect(withoutRuns.map((r) => [r.prompt, r.project, r.settings])).toEqual([
    [PROMPT, { files: {} }, rules.selectNone],
  ]);
}

suite("the output-style arms are abTest arms", {
  "claude-code": (adapter) => {
    it("they type-check as AbArm and name the arms abTest compares", () => {
      typedAsAbArms(adapter);
    });
    it("abTest's strict arm parser accepts them, alone or spread", () => {
      acceptedByAbTest(adapter);
    });
    it("a run sends the style in the with arm's request and switches every style off in the other", () =>
      eachArmsRequest(adapter));
  },
  codex: (adapter) => {
    it("a harness with no output styles gets no arms", () => {
      // Guards: the refusal stands where styles mean nothing.
      expect(adapter.layout.outputStyles).toBeUndefined();
      expect(() => styleArms(STYLE, adapter)).toThrow(Error);
    });
  },
});
