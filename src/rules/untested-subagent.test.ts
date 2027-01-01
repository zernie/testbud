/**
 * `untested-subagent` as a rule module: one finding per surface of its own kind with
 * no test, and the configured discovery reaches the detector.
 */
import { describe, expect, it } from "vitest";

import type {
  RepoFacts,
  TestDiscovery,
  UntestedSurfaces,
} from "../core/repo-facts.js";
import { repoFacts } from "../testing/repo-facts.test-support.js";
import { untestedSubagent } from "./untested-subagent.js";

type Untested = UntestedSurfaces["untested"];

const repo = (untested: (o: TestDiscovery) => Untested): RepoFacts =>
  repoFacts({ untested: (o) => ({ untested: untested(o), notes: [] }) });

const bare = (
  surface: Untested[number]["surface"],
  path: string,
): Untested[number] => ({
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
          "agent ships without a test or eval; add e.g. agents/a.harness.mjs",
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
