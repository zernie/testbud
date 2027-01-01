/** The facts of a repository, each read off a source made of literals. */
import { describe, expect, it } from "vitest";

import { frameAt } from "./core/frame.js";
import { excludeSet } from "./exclude.js";
import { repoFacts } from "./repo-facts.js";
import { repoSource } from "./testing/repo-source.test-support.js";
import { thirdHarness } from "./third-harness.test-support.js";

describe("loadedAfterLaunch", () => {
  const cut = {
    unit: "chars",
    limit: 10,
    excludeSetting: { key: "skip", file: "third.json" },
    capturedFrom: "a test",
  } as const;
  const cutting = {
    ...thirdHarness,
    dialect: { ...thirdHarness.dialect, onDemandFileLimit: cut },
  };
  const folderFiles = () => ({ "pkg/AGENTS.md": "12345", "b/AGENTS.md": "1" });
  const of = (over: Parameters<typeof repoSource>[1]) =>
    repoFacts(
      repoSource({}, { folderFiles, harnesses: [cutting], ...over }),
    ).loadedAfterLaunch();

  it("gives a harness its files, heaviest first, and where it cuts", () => {
    expect(of({})).toMatchObject([
      {
        harness: "third",
        files: [
          { path: "pkg/AGENTS.md", size: 5 },
          { path: "b/AGENTS.md", size: 1 },
        ],
        cut,
      },
    ]);
  });

  it("leaves out what the config excludes and what is outside the scanned folder", () => {
    const only = [{ files: [{ path: "b/AGENTS.md" }] }];
    expect(of({ excludes: excludeSet("/repo", ["pkg"]) })).toMatchObject(only);
    const scope = frameAt("/repo").repo("/repo/b");
    expect(of({ scope })).toMatchObject(only);
  });

  it("gives a harness with no known cut no files to judge", () => {
    const unknown = { ...cutting.dialect, onDemandFileLimit: undefined };
    const harnesses = [{ ...cutting, dialect: unknown }] as const;
    expect(of({ harnesses })).toEqual([
      { harness: "third", files: [], cut: null },
    ]);
  });
});
