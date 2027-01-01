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

const dead = { kind: "dead", line: 3, names: "a.md", why: "gone" } as const;
const header = `<!-- testbud:sha256:0123456789abcdef compiled from x.spec.ts -->\n`;

describe("mark-refs", () => {
  it("fires at the mark's line, in the detector's words", () => {
    expect(found(instructionText({ marks: () => [dead] }))).toEqual([
      expect.objectContaining({
        kind: "finding",
        path: "CLAUDE.md",
        line: 3,
        subject: "CLAUDE.md",
        message: "gone",
      }),
    ]);
  });

  it("says a mark that resolves as holding, and an unchecked one as not checked", () => {
    const [holds, unchecked] = found(
      instructionText({
        marks: () => [
          { kind: "resolves", line: 1, names: "ruff/F401" },
          { kind: "not-checked", line: 2, names: "x/y", why: "no linter" },
        ],
      }),
    );
    expect(holds).toEqual({
      kind: "holds",
      message: "CLAUDE.md:1: ruff/F401",
    });
    expect(unchecked).toEqual({
      kind: "not-checked",
      path: "CLAUDE.md",
      line: 2,
      message: "no linter",
    });
  });
});

describe("mark-refs in a file", () => {
  it.each([
    {
      from: "its header names",
      text: header,
      kind: "not-owed",
      spec: "x.spec.ts",
    },
    {
      from: "beside it",
      text: "# Rules\n",
      kind: "present",
      spec: "CLAUDE.md.spec.ts",
    },
  ] as const)("sends a fix to the spec $from", ({ text, kind, spec }) => {
    // Guards: a hand edit of compiled markdown, which fails integrity (#974).
    const [f] = found(
      instructionText({ text, spec: { kind }, marks: () => [dead] }),
    );
    expect(f).toMatchObject({
      message: `gone (marks compiled from ${spec}: fix them there)`,
    });
  });

  it("says that no file holds a mark, and nothing where there is no file", () => {
    expect(found(instructionText())).toEqual([
      expect.objectContaining({ kind: "n/a" }),
    ]);
    expect(found()).toEqual([]);
  });
});
