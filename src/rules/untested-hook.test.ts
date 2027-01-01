/**
 * `untested-hook` as a rule module: one finding per surface of its own kind with
 * no test, and the configured discovery reaches the detector.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { untestedHook } from "./untested-hook.js";

const unasked = (): never => {
  throw new Error("this rule does not read it");
};

const repo = (untested: RepoFacts["untested"]): RepoFacts => ({
  loadedAfterLaunch: unasked,
  specs: unasked,
  instructionFiles: unasked,
  docs: unasked,
  quotedCalls: unasked,
  untested,
  alwaysLoaded: unasked,
  linterRules: unasked,
  scripts: unasked,
});

const bare = (
  surface: ReturnType<RepoFacts["untested"]>[number]["surface"],
  path: string,
): ReturnType<RepoFacts["untested"]>[number] => ({
  surface,
  path,
  suggestedTest: ".testbud/hooks/a.hook.harness.ts",
  harnesses: ["reads-it"],
});

describe("untested-hook", () => {
  it("names the surface's file and where to put its test", () => {
    const facts = repo(() => [bare("hook", ".testbud/hooks/a.hook.ts")]);
    expect(untestedHook.findings(facts, {})).toEqual([
      {
        kind: "finding",
        path: ".testbud/hooks/a.hook.ts",
        subject: ".testbud/hooks/a.hook.ts",
        message:
          "hook .testbud/hooks/a.hook.ts ships without a test or eval; add e.g. .testbud/hooks/a.hook.harness.ts",
        harnesses: ["reads-it"],
      },
    ]);
  });

  it("leaves a surface of another kind to its own rule", () => {
    const facts = repo(() => [bare("skill", "x.md")]);
    expect(untestedHook.findings(facts, {})).toEqual([]);
  });

  it("looks for tests where the config says", () => {
    const options = { include: ["**/*.check.mjs"] };
    const facts = repo((asked) =>
      asked === options ? [] : [bare("hook", ".testbud/hooks/a.hook.ts")],
    );
    expect(untestedHook.findings(facts, options)).toEqual([]);
  });
});
