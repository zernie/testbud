/** The per-file cut of every harness that reads the repository, each its own. */
import { describe, expect, it } from "vitest";

import type { OnDemandCheck } from "./core/on-demand-limits.js";
import { checkOnDemandLimit, type HarnessOnDemand } from "./on-demand-lint.js";
import { THREE } from "./third-harness.test-support.js";

/** A cut of 10 characters, and the files over it. */
const over = (...paths: readonly string[]): OnDemandCheck => {
  const files = paths.map((path) => ({
    path,
    size: 20,
    when: "subdirectory" as const,
  }));
  return {
    kind: "checked",
    unit: "chars",
    limit: 10,
    rule: {
      unit: "chars",
      limit: 10,
      excludeSetting: { key: "skip", file: "settings.json" },
      capturedFrom: "test",
    },
    files,
    over: files,
  };
};

/** What the check annotates, and its counts, for these harnesses. */
function linted(measured: readonly HarnessOnDemand[]) {
  const said: string[] = [];
  const counts = checkOnDemandLimit({
    ruleId: "some-rule",
    severityAt: () => "error",
    mayFire: true,
    scope: ".",
    silent: true,
    measure: () => measured,
    annotate: (_, message) => said.push(message),
  });
  return { said, counts };
}

describe("checkOnDemandLimit over several harnesses", () => {
  it("one file over two harnesses' cuts is a finding of each, named", () => {
    const [one, two, three] = THREE;
    const { said, counts } = linted([
      { harness: one.name, check: over("pkg/a.md") },
      { harness: two.name, check: over("pkg/a.md") },
      { harness: three.name, check: over() },
    ]);
    expect(counts).toEqual({ issues: 2, errors: 2 });
    // Guards: two findings on one file that read the same.
    expect(said.map((s) => s.includes(`(${one.name})`))).toEqual([true, false]);
    expect(said.map((s) => s.includes(`(${two.name})`))).toEqual([false, true]);
  });

  it("a harness with no known cut hides nothing the others find", () => {
    const [one, two, three] = THREE;
    const { counts } = linted([
      { harness: one.name, check: { kind: "not-modelled" } },
      { harness: two.name, check: { kind: "not-modelled" } },
      { harness: three.name, check: over("pkg/a.md") },
    ]);
    expect(counts.issues).toBe(1);
  });
});
