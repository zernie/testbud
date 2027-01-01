/**
 * `spec-refs` as a rule module: each reference that no longer resolves is one
 * finding at the compiled file, naming the spec to edit.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { instructionText } from "../testing/repo-facts.test-support.js";
import { specRefs } from "./spec-refs.js";

type Spec = ReturnType<RepoFacts["specs"]>[number];

const spec = (target: string, dead: readonly string[] | null): Spec => ({
  path: `${target}.spec.ts`,
  target,
  asked: true,
  source: () => "",
  compiled: () =>
    Promise.resolve(dead === null ? null : { dead, overBudget: ["too long"] }),
  similarRules: () => Promise.resolve([]),
});
const found = (...specs: readonly Spec[]) =>
  specRefs.findings({ specs: () => specs, instructionFiles: () => [] });

describe("spec-refs", () => {
  it("says each dead reference at the compiled file, with its spec", async () => {
    expect(await found(spec("sub/CLAUDE.md", ["no a", "no b"]))).toMatchObject([
      {
        kind: "finding",
        path: "sub/CLAUDE.md",
        message: "sub/CLAUDE.md: no a (from sub/CLAUDE.md.spec.ts)",
      },
      { message: "sub/CLAUDE.md: no b (from sub/CLAUDE.md.spec.ts)" },
    ]);
  });

  it("is silent on references that resolve, and leaves sizes to their rule", async () => {
    expect(await found(spec("CLAUDE.md", []))).toEqual([]);
  });

  it("is silent on a spec that nothing was compiled from", async () => {
    // Guards: a never-compiled spec, which `compile` reports, being doubled.
    expect(await found(spec("CLAUDE.md", null))).toEqual([]);
  });

  it("says a stamp that names a spec which is gone, at no line", async () => {
    const files = [
      instructionText({
        path: "a/CLAUDE.md",
        spec: { kind: "gone", spec: "gone.spec.ts" },
      }),
      instructionText(),
    ];
    const said = await specRefs.findings({
      specs: () => [],
      instructionFiles: () => files,
    });
    expect(said).toMatchObject([
      {
        path: "a/CLAUDE.md",
        message:
          'a/CLAUDE.md references "gone.spec.ts" but that spec no longer exists.',
      },
    ]);
    expect(said[0]).not.toHaveProperty("line");
  });
});
