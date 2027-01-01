/**
 * `untested-hook` as a rule module: one finding per surface of its own kind with
 * no test, and the configured discovery reaches the detector.
 */
import { describe, expect, it } from "vitest";

import type {
  RepoFacts,
  TestDiscovery,
  UntestedSurfaces,
} from "../core/repo-facts.js";
import { repoFacts } from "../testing/repo-facts.test-support.js";
import { untestedHook } from "./untested-hook.js";

type Untested = UntestedSurfaces["untested"];

const repo = (untested: (o: TestDiscovery) => Untested): RepoFacts =>
  repoFacts({ untested: (o) => ({ untested: untested(o), notes: [] }) });

const bare = (
  surface: Untested[number]["surface"],
  path: string,
): Untested[number] => ({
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
          "hook ships without a test or eval; add e.g. .testbud/hooks/a.hook.harness.ts",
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
