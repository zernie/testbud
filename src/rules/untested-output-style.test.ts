/**
 * `untested-output-style` as a rule module: one finding per surface of its own kind with
 * no test, and the configured discovery reaches the detector.
 */
import { describe, expect, it } from "vitest";

import type {
  RepoFacts,
  TestDiscovery,
  UntestedSurfaces,
} from "../core/repo-facts.js";
import { repoFacts } from "../testing/repo-facts.test-support.js";
import { untestedOutputStyle } from "./untested-output-style.js";

type Untested = UntestedSurfaces["untested"];

const repo = (untested: (o: TestDiscovery) => Untested): RepoFacts =>
  repoFacts({ untested: (o) => ({ untested: untested(o), notes: [] }) });

const bare = (
  surface: Untested[number]["surface"],
  path: string,
): Untested[number] => ({
  surface,
  path,
  suggestedTest: "styles/a.harness.mjs",
  harnesses: ["reads-it"],
});

describe("untested-output-style", () => {
  it("names the surface's file and where to put its test", () => {
    const facts = repo(() => [bare("output-style", "styles/a.md")]);
    expect(untestedOutputStyle.findings(facts, {})).toEqual([
      {
        kind: "finding",
        path: "styles/a.md",
        subject: "styles/a.md",
        message:
          "output-style ships without a test or eval; add e.g. styles/a.harness.mjs",
        harnesses: ["reads-it"],
      },
    ]);
  });

  it("leaves a surface of another kind to its own rule", () => {
    const facts = repo(() => [bare("skill", "x.md")]);
    expect(untestedOutputStyle.findings(facts, {})).toEqual([]);
  });

  it("looks for tests where the config says", () => {
    const options = { include: ["**/*.check.mjs"] };
    const facts = repo((asked) =>
      asked === options ? [] : [bare("output-style", "styles/a.md")],
    );
    expect(untestedOutputStyle.findings(facts, options)).toEqual([]);
  });
});
