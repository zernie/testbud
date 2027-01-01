/**
 * `doc-refs` as a rule module: one finding per broken call, uncounted at `warn`.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { repoFacts } from "../testing/repo-facts.test-support.js";
import { docRefs } from "./doc-refs.js";

const found = (...calls: ReturnType<RepoFacts["quotedCalls"]>) =>
  docRefs.findings(repoFacts({ quotedCalls: () => calls }));
const call = {
  path: "docs/a.md",
  call: "file",
  value: "no.md",
  why: "File not found",
};

describe("doc-refs", () => {
  it("fires at the fence's line, quoting the call", () => {
    expect(found({ ...call, line: 3 })).toEqual([
      expect.objectContaining({
        kind: "finding",
        path: "docs/a.md",
        line: 3,
        message: 'file("no.md") — File not found',
      }),
    ]);
  });

  it("names the file alone where the line is not known", () => {
    expect(found(call)[0]).not.toHaveProperty("line");
  });

  it("asks for its lines to be notes at warn", () => {
    // Guards: a `warn` line counted among the run's findings.
    expect(docRefs.atWarn).toBe("note");
  });

  it("is silent where every call resolves", () => {
    expect(found()).toEqual([]);
  });
});
