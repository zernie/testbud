/**
 * `require-instructions-spec` as a rule module: a file that owes a spec is told
 * the ways out, and a header naming a missing spec is said at its file.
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
    const [said] = found(file("sub/CLAUDE.md", { kind: "owed", why: "" }));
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

  it("says a header whose spec is gone, on a skill too, at no line", () => {
    const gone = { kind: "gone", spec: "gone.spec.ts" } as const;
    const said = found(
      file("CLAUDE.md", gone),
      file("skills/a/SKILL.md", gone, "skill"),
    );
    expect(said).toMatchObject([
      {
        message:
          'CLAUDE.md references "gone.spec.ts" but that spec no longer exists.',
      },
      { path: "skills/a/SKILL.md" },
    ]);
    expect(said[0]).not.toHaveProperty("line");
  });

  it("leaves a skill with no spec to the skills' rule", () => {
    const owed = { kind: "owed", why: "" } as const;
    expect(found(file("skills/a/SKILL.md", owed, "skill"))).toEqual([]);
  });

  it("is silent on a file with its spec, or owing none", () => {
    expect(
      found(
        file("CLAUDE.md", { kind: "present" }),
        file("AGENTS.md", { kind: "not-owed" }),
      ),
    ).toEqual([]);
  });
});
