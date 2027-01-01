/**
 * `require-skill-spec` as a rule module: a skill that owes a spec is said at
 * line 1; other files and skills owing none are not.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { requireSkillSpec } from "./require-skill-spec.js";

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
  requireSkillSpec.findings({ instructionFiles: () => files });

const OWED = { kind: "owed", why: "" } as const;

describe("require-skill-spec", () => {
  it("names the spec a skill lacks", () => {
    expect(found(file("skills/a/SKILL.md", OWED, "skill"))).toMatchObject([
      {
        kind: "finding",
        path: "skills/a/SKILL.md",
        line: 1,
        message:
          'No spec file found for "skills/a/SKILL.md". Expected "skills/a/SKILL.md.spec.ts".',
      },
    ]);
  });

  it("is silent on an instruction file and on a skill owing none", () => {
    expect(
      found(
        file("CLAUDE.md", OWED),
        file("skills/b/SKILL.md", { kind: "not-owed" }, "skill"),
        file(
          "skills/c/SKILL.md",
          { kind: "gone", spec: "gone.spec.ts" },
          "skill",
        ),
      ),
    ).toEqual([]);
  });
});
