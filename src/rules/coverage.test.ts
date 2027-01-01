/**
 * `coverage` as a rule module: each threshold set is one line, a finding about
 * the repository when missed.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { coverage } from "./coverage.js";

type Scripts = Awaited<ReturnType<RepoFacts["scripts"]>>;
type Options = Parameters<typeof coverage.findings>[1];

const found = (
  options: Options,
  {
    enabled = 4,
    documented = 1,
    scripts = { percent: 50 },
  }: {
    readonly enabled?: number;
    readonly documented?: number;
    readonly scripts?: Scripts;
  } = {},
) =>
  coverage.findings(
    {
      linterRules: () => ({ enabled, documented }),
      scripts: () => Promise.resolve(scripts),
    },
    options,
  );

describe("coverage", () => {
  it("finds each share under its threshold", async () => {
    expect(await found({ linterRules: 80, scripts: 80 })).toEqual([
      { kind: "repository", message: "linterRules: 25% (threshold: 80%)" },
      { kind: "repository", message: "scripts: 50% (threshold: 80%)" },
    ]);
  });

  it("holds at the threshold", async () => {
    expect(await found({ linterRules: 25, scripts: 50 })).toMatchObject([
      { kind: "holds" },
      { kind: "holds" },
    ]);
  });

  it("counts no enabled linter rule as all documented", async () => {
    expect(await found({ linterRules: 80 }, { enabled: 0 })).toEqual([
      { kind: "holds", message: "linterRules: 100% (threshold: 80%)" },
    ]);
  });

  it("never reads a package.json that does not parse as covered", async () => {
    expect(
      await found({ scripts: 0 }, { scripts: { unreadable: "bad JSON" } }),
    ).toEqual([
      {
        kind: "repository",
        message: "scripts: package.json does not parse (bad JSON)",
      },
    ]);
  });

  it("says nothing with no threshold set", async () => {
    expect(await found(undefined)).toEqual([]);
    expect(await found({})).toEqual([]);
  });
});
