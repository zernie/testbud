/**
 * `context-truncation` as a rule module: a file over the cut fires, for each
 * harness that cuts it, and a harness with no known cut is said out loud.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { contextTruncation } from "./context-truncation.js";

type Loaded = ReturnType<RepoFacts["loadedAfterLaunch"]>[number];

/** One harness that cuts at 10 characters, and its files with their sizes. */
const cutting = (
  harness: string,
  files: Readonly<Record<string, number>>,
): Loaded => ({
  harness,
  files: Object.entries(files).map(([path, size]) => ({ path, size })),
  cut: {
    unit: "chars",
    limit: 10,
    excludeSetting: { key: "skip", file: "settings.json" },
  },
});
const unknown = (harness: string): Loaded => ({
  harness,
  files: [],
  cut: null,
});
const said = (loaded: readonly Loaded[], limit?: number) =>
  contextTruncation.findings(
    { loadedAfterLaunch: () => loaded },
    limit === undefined ? {} : { limit },
  );

describe("context-truncation", () => {
  it("fires at a file over the cut, with its size, the cut and the cure", () => {
    const [found, ...rest] = said([cutting("one", { "a.md": 11, "b.md": 10 })]);
    expect(rest).toEqual([]);
    expect(found).toMatchObject({
      kind: "finding",
      path: "a.md",
      harnesses: ["one"],
    });
    expect(found?.message).toMatch(/^a\.md is 11 chars, .* 10: .*`skip`/);
  });

  it("takes the repository's own limit over the harness's", () => {
    const loaded = [cutting("one", { "a.md": 11, "b.md": 5 })];
    expect(said(loaded, 20)).toEqual([]);
    expect(said(loaded, 4)).toHaveLength(2);
  });

  it("names whose cut it is when several harnesses cut", () => {
    const both = ["one", "two"].map((name) => cutting(name, { "a.md": 11 }));
    // Guards: two findings on one file that read the same.
    expect(said(both).map((f) => f.message.slice(-5))).toEqual([
      "(one)",
      "(two)",
    ]);
  });

  it("says a harness with no known cut, and still judges the others", () => {
    expect(said([unknown("one"), cutting("two", { "a.md": 11 })])).toEqual([
      { kind: "n/a", message: "n/a — one has no modelled per-file cut" },
      expect.objectContaining({ kind: "finding", harnesses: ["two"] }),
    ]);
  });
});
