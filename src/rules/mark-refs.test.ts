/**
 * `mark-refs` as a rule module: a dead mark fires at its line, an unchecked one is
 * not a pass, and a compiled file says where its marks are fixed.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import {
  instructionText,
  repoFacts,
} from "../testing/repo-facts.test-support.js";
import { markRefs } from "./mark-refs.js";

type Text = ReturnType<RepoFacts["instructionFiles"]>[number];
const found = (...files: readonly Text[]) =>
  markRefs.findings(repoFacts({ instructionFiles: () => files }));

const dead = {
  kind: "dead",
  to: "file",
  line: 3,
  names: "a.md",
  why: "gone",
} as const;

describe("mark-refs", () => {
  it("fires at the mark's line, in the detector's words, under its file", () => {
    expect(found(instructionText({ marks: () => [dead] }))).toEqual([
      { kind: "plain", message: "CLAUDE.md (inline mode):" },
      expect.objectContaining({
        kind: "finding",
        path: "CLAUDE.md",
        line: 3,
        subject: "CLAUDE.md",
        message: "gone",
      }),
    ]);
  });

  it("says a linter rule that resolves as holding, and an unchecked one as not checked", () => {
    const [, ...said] = found(
      instructionText({
        marks: () => [
          { kind: "resolves", to: "rule", line: 1, names: "ruff/F401" },
          { kind: "resolves", to: "file", line: 4, names: "a.md" },
          {
            kind: "not-checked",
            to: "rule",
            line: 2,
            names: "x/y",
            why: "no linter",
          },
        ],
      }),
    );
    expect(said).toEqual([
      { kind: "holds", message: "CLAUDE.md:1: ruff/F401" },
      {
        kind: "not-checked",
        path: "CLAUDE.md",
        line: 2,
        message: "no linter",
      },
    ]);
  });
});

describe("mark-refs in a file", () => {
  it("sends a fix of a compiled file to its spec", () => {
    // Guards: a hand edit of compiled markdown, which fails integrity (#974).
    const file = { compiledFrom: "x.spec.ts", marks: () => [dead] };
    expect(found(instructionText(file))[0]).toMatchObject({
      message: "CLAUDE.md (marks compiled from x.spec.ts: fix them there):",
    });
  });

  it("says that no file holds a mark, and nothing where there is no file", () => {
    expect(found(instructionText())).toEqual([
      expect.objectContaining({ kind: "n/a" }),
    ]);
    expect(found()).toEqual([]);
  });
});
