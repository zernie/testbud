/**
 * `instruction-import-resolves` — its policy, and how each unresolved import
 * reads: located in the file that WRITES the import, at the token's line.
 */
import { describe, it, expect } from "vitest";

import type { Held } from "../core/held.js";
import type { UnresolvedImport } from "../core/instruction-imports.js";
import { RULE_GROUPS } from "./groups.js";
import { findingsOf } from "../core/apply-rules.js";
import { instructionImportResolves } from "./instruction-import-resolves.js";
import { ruleInput } from "../testing/rule-input.test-support.js";

const ISSUE: Held<UnresolvedImport> = {
  path: "sub/notes.md",
  token: "@notes.md",
  from: "sub/RULES.md",
  line: 4,
  fromScope: "repo",
  resolution: { kind: "missing" },
  seenIn: "both",
  harnesses: ["reads-it"],
};

const reported = (issues: readonly Held<UnresolvedImport>[]) =>
  findingsOf(
    instructionImportResolves,
    ruleInput({ instructionImportIssues: issues }),
  );

describe("instruction-import-resolves", () => {
  it("is a graded, decidable rule on at warn", () => {
    expect(instructionImportResolves.id).toBe("instruction-import-resolves");
    expect(instructionImportResolves.bucket).toBe("external-decidable");
    expect(instructionImportResolves.defaultSeverity).toBe("warn");
    expect(RULE_GROUPS[instructionImportResolves.group].graded).toBe(true);
  });

  it("a finding sits at the importing file and the token's line, named by the token", () => {
    expect(reported([ISSUE])).toEqual([
      expect.objectContaining({
        kind: "finding",
        path: "sub/RULES.md",
        line: 4,
        subject: "@notes.md",
        // Guards: a finding named for a harness that does not hold it.
        harnesses: ["reads-it"],
      }),
    ]);
  });

  it("a case mismatch names the file's real spelling", () => {
    const [f] = reported([
      {
        ...ISSUE,
        resolution: { kind: "case-mismatch", actual: "sub/Notes.md" },
      },
    ]);
    expect(f?.message).toContain("sub/Notes.md");
  });

  it("no unresolved import, no finding", () => {
    expect(reported([])).toEqual([]);
  });
});

describe("instruction-import-resolves — scope and kinds", () => {
  it("prints this copy's view and prices the committed one", () => {
    // An import in one machine's file is printed, never priced; one in a
    // committed file this copy does not load (a `CLAUDE.local.md` supersedes
    // it) is priced and printed too: a point is never lost to an unseen line.
    const local: Held<UnresolvedImport> = {
      ...ISSUE,
      from: "CLAUDE.local.md",
      fromScope: "local",
      seenIn: "effective",
    };
    const hidden: Held<UnresolvedImport> = {
      ...ISSUE,
      from: "AGENTS.md",
      seenIn: "committed",
    };
    const found = reported([ISSUE, local, hidden]);
    expect(found.map((f) => [f.path, f.price !== undefined])).toEqual([
      ["sub/RULES.md", true],
      ["CLAUDE.local.md", false],
      ["AGENTS.md", true],
    ]);
  });

  // Guards: a file git ignores costing points, or failing `lint` in CI.
  it.each<UnresolvedImport["resolution"]>([
    { kind: "not-checked", because: "git-ignored" },
    { kind: "case-mismatch", actual: "sub/Notes.md" },
  ])("$kind is said, free, and at most a warning", (resolution) => {
    const [f] = reported([{ ...ISSUE, resolution }]);
    expect(f?.price).toBeUndefined();
    expect(f?.ceiling).toBe("warn");
    expect(f?.message).toContain(ISSUE.path);
  });

  it("an import naming something that is not a file says what it is", () => {
    const [dir] = reported([
      { ...ISSUE, resolution: { kind: "not-a-file", is: "dir" } },
    ]);
    expect(dir?.message).toContain("directory");
    const [other] = reported([
      { ...ISSUE, resolution: { kind: "not-a-file", is: "other" } },
    ]);
    expect(other?.message).not.toContain("directory");
    expect(other?.message).not.toContain("does not exist");
  });
});

describe("instruction-import-resolves — its short words", () => {
  it.each<UnresolvedImport["resolution"]>([
    { kind: "missing" },
    { kind: "case-mismatch", actual: "Notes.md" },
    { kind: "not-a-file", is: "dir" },
    { kind: "not-a-file", is: "other" },
    { kind: "not-checked", because: "git-ignored" },
    { kind: "not-checked", because: "package-not-installed" },
  ])("$kind names the file and the token", (resolution) => {
    const brief = reported([{ ...ISSUE, resolution }])[0]?.brief;
    // Guards: a first screen that does not say which file imports what.
    expect(brief?.problem).toContain(ISSUE.from);
    expect(brief?.problem).toContain(ISSUE.token);
    // Guards: the real spelling dropped from a case mismatch.
    if (resolution.kind === "case-mismatch")
      expect(brief?.edit).toContain("Notes.md");
  });
});
