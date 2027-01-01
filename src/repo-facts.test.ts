/** The facts of a repository, each read off a source made of literals. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { frameAt } from "./core/frame.js";
import { mapView } from "./core/map-view.js";
import { excludeSet } from "./exclude.js";
import { repoFacts } from "./repo-facts.js";
import { inRepo, repoSource } from "./testing/repo-source.test-support.js";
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

describe("each fact", () => {
  const files = { "AGENTS.md": "text", "a/AGENTS.md.spec.ts": "source" };

  it("is read when it is asked for, and once", () => {
    const quotedCalls = vi.fn(repoSource().quotedCalls);
    const facts = repoFacts(repoSource(files, { quotedCalls }));
    expect(quotedCalls).not.toHaveBeenCalled();
    expect(facts.quotedCalls()).toBe(facts.quotedCalls());
    expect(quotedCalls).toHaveBeenCalledOnce();
  });

  it("is of the repository the source reads", () => {
    const instructionFiles = [inRepo("AGENTS.md")];
    const facts = repoFacts(repoSource(files, { instructionFiles }));
    expect(facts.instructionFiles()).toMatchObject([{ text: "text" }]);
    expect(facts.specs()).toMatchObject([{ path: "a/AGENTS.md.spec.ts" }]);
    expect(facts.docs()).toEqual({ kind: "off" });
    expect(facts.unparsedMcpConfigs()).toEqual([]);
    expect(facts.untested({}).untested).toEqual([]);
    expect(facts.alwaysLoaded({})).toEqual([]);
  });
});

describe("scripts", () => {
  const share = async (manifest: string) => {
    const root = mkdtempSync(join(tmpdir(), "testbud-repo-facts-"));
    try {
      writeFileSync(join(root, "package.json"), manifest);
      return await repoFacts(
        repoSource({}, { view: mapView({}, root) }),
      ).scripts();
    } finally {
      rmSync(root, { recursive: true });
    }
  };

  it("is the share a spec names", async () => {
    expect(await share('{"scripts":{"test":"true"}}')).toEqual({ percent: 0 });
  });

  it("says why the manifest was not read", async () => {
    expect(await share("{")).toHaveProperty("unreadable");
  });
});
