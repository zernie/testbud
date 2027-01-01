/**
 * `duplicate-rules` as a rule module: one finding per near-duplicate pair, at
 * the file the spec compiles to.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { duplicateRules } from "./duplicate-rules.js";

type Spec = ReturnType<RepoFacts["specs"]>[number];
type Pairs = Awaited<ReturnType<Spec["similarRules"]>>;

const spec = (pairs: Pairs): Spec => ({
  path: "sub/CLAUDE.md.spec.ts",
  target: "sub/CLAUDE.md",
  asked: true,
  source: () => "",
  compiled: () => Promise.resolve(null),
  similarRules: () => Promise.resolve(pairs),
});
const found = (...specs: readonly Spec[]) =>
  duplicateRules.findings({ specs: () => specs });

describe("duplicate-rules", () => {
  it("counts every pair, each with its distance", async () => {
    const pairs = [
      { a: "r0", b: "r1", distance: 0.1 },
      { a: "r0", b: "r2", distance: 0.25 },
    ];
    expect(await found(spec(pairs))).toMatchObject([
      { kind: "plain", beside: "findings" },
      {
        kind: "finding",
        path: "sub/CLAUDE.md",
        message: "r0  ↔  r1  (distance: 0.100)",
      },
      { message: "r0  ↔  r2  (distance: 0.250)" },
      { kind: "plain", beside: "findings" },
    ]);
  });

  it("says that it looked when no spec has a pair", async () => {
    expect(await found(spec([]))).toMatchObject([{ kind: "holds" }]);
  });

  it("leaves out a spec the run was not asked about", async () => {
    // Guards: a targeted CI check failing on a pair elsewhere in the repository.
    const pair = spec([{ a: "r0", b: "r1", distance: 0.1 }]);
    expect(await found({ ...pair, asked: false })).toEqual([]);
  });

  it("says nothing where there is no spec", async () => {
    expect(await found()).toEqual([]);
  });
});
