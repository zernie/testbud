/**
 * `untested-subagent` as a rule module: one finding per surface of its own kind with
 * no test, and the configured discovery reaches the detector.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { untestedSubagent } from "./untested-subagent.js";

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
  suggestedTest: "agents/a.harness.mjs",
  harnesses: ["reads-it"],
});

describe("untested-subagent", () => {
  it("names the surface's file and where to put its test", () => {
    const facts = repo(() => [bare("agent", "agents/a.md")]);
    expect(untestedSubagent.findings(facts, {})).toEqual([
      {
        kind: "finding",
        path: "agents/a.md",
        subject: "agents/a.md",
        message:
          "agent agents/a.md ships without a test or eval; add e.g. agents/a.harness.mjs",
        harnesses: ["reads-it"],
      },
    ]);
  });

  it("leaves a surface of another kind to its own rule", () => {
    const facts = repo(() => [bare("skill", "x.md")]);
    expect(untestedSubagent.findings(facts, {})).toEqual([]);
  });

  it("looks for tests where the config says", () => {
    const options = { include: ["**/*.check.mjs"] };
    const facts = repo((asked) =>
      asked === options ? [] : [bare("agent", "agents/a.md")],
    );
    expect(untestedSubagent.findings(facts, options)).toEqual([]);
  });
});
