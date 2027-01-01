/**
 * `compile-budget` as a rule module: each budget a compiled file is over is one
 * finding at that file, and `lint` reports them only at `error`.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { compileBudget } from "./compile-budget.js";

type Spec = ReturnType<RepoFacts["specs"]>[number];

const spec = (overBudget: readonly string[] | null): Spec => ({
  path: "sub/CLAUDE.md.spec.ts",
  target: "sub/CLAUDE.md",
  asked: true,
  source: () => "",
  compiled: () =>
    Promise.resolve(
      overBudget === null ? null : { dead: ["gone"], overBudget },
    ),
  similarRules: () => Promise.resolve([]),
});
const found = (...specs: readonly Spec[]) =>
  compileBudget.findings({ specs: () => specs });

describe("compile-budget", () => {
  it("says each budget at the compiled file, with its spec", async () => {
    expect(await found(spec(["entry too long"]))).toMatchObject([
      {
        kind: "finding",
        path: "sub/CLAUDE.md",
        message: "sub/CLAUDE.md: entry too long (from sub/CLAUDE.md.spec.ts)",
      },
    ]);
  });

  it("is silent within budgets, and on a spec never compiled", async () => {
    expect(await found(spec([]), spec(null))).toEqual([]);
  });

  it("declares that lint reports it only at error", () => {
    // Guards: the default `warn` printing size findings in `lint`.
    expect(compileBudget.atWarn).toBe("silent");
  });
});
