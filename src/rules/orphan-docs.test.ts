/**
 * `orphan-docs` as a rule module: one finding per doc, and a run with no `orphans`
 * block says it looked at nothing.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { repoFacts } from "../testing/repo-facts.test-support.js";
import { orphanDocs } from "./orphan-docs.js";

const found = (docs: ReturnType<RepoFacts["docs"]>) =>
  orphanDocs.findings(repoFacts({ docs: () => docs }));
const read = (...unreferenced: readonly string[]) =>
  found({
    kind: "read",
    unreferenced,
    total: 3,
    include: ["docs/**/*.md"],
  });

describe("orphan-docs", () => {
  it("fires once at each doc nothing references", () => {
    const said = read("docs/a.md", "docs/b.md");
    expect(said.filter((one) => !("beside" in one))).toEqual([
      expect.objectContaining({ kind: "finding", path: "docs/a.md" }),
      expect.objectContaining({ kind: "finding", path: "docs/b.md" }),
    ]);
    // Guards: what was read and the ways out, said beside findings alone.
    expect(said.filter((one) => "beside" in one)).toHaveLength(3);
  });

  it("says what held where every doc is referenced", () => {
    expect(read()).toEqual([
      {
        kind: "holds",
        message: "no orphan docs (3 scanned across docs/**/*.md)",
      },
    ]);
    expect(
      found({ kind: "read", unreferenced: [], total: 0, include: [] }),
    ).toEqual([
      expect.objectContaining({
        message: "no orphan docs (0 scanned across no include patterns)",
      }),
    ]);
  });

  it("says it is not enabled where the config names no folder", () => {
    // Guards: silence reading as a clean docs folder.
    expect(found({ kind: "off" })).toEqual([
      expect.objectContaining({ kind: "n/a" }),
    ]);
  });
});
