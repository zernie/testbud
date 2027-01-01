/**
 * `doc-refs` as a rule module: one finding per broken call, uncounted at `warn`.
 */
import { describe, expect, it } from "vitest";

import type { QuotedCalls } from "../core/repo-facts.js";
import { repoFacts } from "../testing/repo-facts.test-support.js";
import { docRefs } from "./doc-refs.js";

const REPORT: QuotedCalls = {
  filesScanned: 4,
  filesIgnored: 0,
  blocksIgnored: 0,
  refs: [],
  errors: [],
  unverified: 0,
  placeholders: 0,
};
const found = (over: Partial<QuotedCalls>) =>
  docRefs.findings(repoFacts({ quotedCalls: () => ({ ...REPORT, ...over }) }));
const broken = {
  file: "docs/a.md",
  line: 3,
  kind: "file",
  value: "no.md",
  message: "File not found",
} as const;

describe("doc-refs", () => {
  it("fires at the fence's line, quoting the call", () => {
    expect(found({ refs: [broken], errors: [broken] })).toEqual([
      { kind: "plain", message: "scanned 4 files" },
      { kind: "plain", message: "1 testbud refs in code blocks" },
      {
        kind: "finding",
        path: "docs/a.md",
        line: 3,
        subject: "docs/a.md",
        message: 'file("no.md") — File not found',
      },
    ]);
  });

  it("says what it read where every call resolves, and what it left out", () => {
    // Guards: a run that could check nothing reading as a clean one.
    expect(found({ filesIgnored: 1, unverified: 2 })).toMatchObject([
      {
        message:
          "scanned 4 files (1 via testbud:ignore-file, 2 unverified (no tool or package.json to check against))",
      },
      { message: "0 testbud refs in code blocks — all valid" },
    ]);
  });

  it("asks for its lines to be notes at warn", () => {
    // Guards: a `warn` line counted among the run's findings.
    expect(docRefs.atWarn).toBe("note");
  });
});
