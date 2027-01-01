/**
 * `require-instructions-spec` as a rule module: a file that owes a spec is told
 * the ways out.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { requireInstructionsSpec } from "./require-instructions-spec.js";

type File = ReturnType<RepoFacts["instructionFiles"]>[number];

const file = (
  path: string,
  spec: File["spec"],
  surface: File["surface"] = "instruction",
): File => ({
  path,
  surface,
  text: "",
  spec,
  marks: () => [],
  symbols: () => Promise.resolve([]),
  mcpTools: () => [],
});
const found = (...files: readonly File[]) =>
  requireInstructionsSpec.findings({ instructionFiles: () => files });

describe("require-instructions-spec", () => {
  it("says at line 1 which spec is expected and what to do", () => {
    const [said] = found(file("sub/CLAUDE.md", { kind: "owed" }));
    expect(said).toMatchObject({
      kind: "finding",
      path: "sub/CLAUDE.md",
      line: 1,
    });
    expect(said).toHaveProperty(
      "message",
      expect.stringContaining('Expected "sub/CLAUDE.md.spec.ts".\n1. '),
    );
  });

  it("leaves a skill with no spec to the skills' rule", () => {
    const owed = { kind: "owed" } as const;
    expect(found(file("skills/a/SKILL.md", owed, "skill"))).toEqual([]);
  });

  it("is silent on a file with its spec, or owing none", () => {
    expect(
      found(
        file("CLAUDE.md", { kind: "present" }),
        file("AGENTS.md", { kind: "not-owed" }),
        file("b/CLAUDE.md", { kind: "gone", spec: "gone.spec.ts" }),
      ),
    ).toEqual([]);
  });
});
