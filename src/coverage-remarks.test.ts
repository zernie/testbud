/** What `lint` says beside the surfaces with no test, as remarks. */
import { describe, expect, it } from "vitest";

import { coverageRemarks } from "./coverage-remarks.js";
import type { Surface, UntestedReport } from "./test-coverage.js";

const skill: Surface = {
  kind: "skill",
  name: "a",
  path: "a.md",
  tokens: [],
  ignored: false,
};
const NOTHING = { covered: [], untested: [], decisions: [] };

const report = (over: Partial<UntestedReport>): UntestedReport => ({
  ...NOTHING,
  total: 1,
  exempt: 0,
  exemptSurfaces: [],
  testExt: "mjs",
  harness: NOTHING,
  evals: NOTHING,
  unmeasuredHookLines: 0,
  ...over,
});

describe("coverageRemarks", () => {
  it("a repository with every surface tested holds, and says no more", () => {
    expect(coverageRemarks(report({ exempt: 2 }))).toEqual([
      {
        kind: "holds",
        message: "all 1 surface(s) have a test or eval (2 exempt)",
      },
    ]);
  });

  it("says that a harness alone never measured whether a skill fires", () => {
    const evals = { ...NOTHING, untested: [skill] };
    const [, unasked] = coverageRemarks(report({ evals }));
    expect(unasked).toMatchObject({ kind: "plain" });
    expect(unasked?.message).toMatch(/^…but 1 of them have no `\*\.eval\.mjs`/);
  });

  // Guards: words about findings printed where the config turned each one off.
  it("says what stands beside findings only where one is left", () => {
    const untested = [skill];
    const said = coverageRemarks(
      report({ untested, harness: { ...NOTHING, untested } }),
    );
    expect(said.map((r) => r.beside)).toEqual(said.map(() => "findings"));
    expect(said[0]?.message).toMatch(
      /^Two gaps, two costs: 1 with no deterministic harness .* 0 never/,
    );
  });

  it("counts the hook lines nothing measures, tested or not", () => {
    const messages = coverageRemarks(report({ unmeasuredHookLines: 3 })).map(
      (r) => r.message,
    );
    expect(messages[1]).toMatch(/^3 hand-written hook line\(s\)/);
  });
});
