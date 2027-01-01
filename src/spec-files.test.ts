/** The specs of a repository, each running one counted by the test. */
import { describe, expect, it } from "vitest";

import { instructionFile } from "./core/spec.js";
import { excludeSet } from "./exclude.js";
import type { RepoSource } from "./repo-source.js";
import { specFacts, type SpecRuns } from "./spec-files.js";
import { inRepo, repoSource } from "./testing/repo-source.test-support.js";

const FILES = {
  "CLAUDE.md": "# Rules\n",
  "CLAUDE.md.spec.ts": "source",
  "sub/AGENTS.md":
    "<!-- testbud:sha256:0a compiled from CLAUDE.md.spec.ts -->\n",
  "never/CLAUDE.md.spec.ts": "never compiled",
  "node_modules/x/CLAUDE.md.spec.ts": "someone else's",
};
const ROOT_SPEC = "CLAUDE.md.spec.ts";
const DEAD = { dead: ["gone"], overBudget: [] };

const factsOf = (
  runs: Partial<SpecRuns> = {},
  over: Partial<RepoSource> = {},
) => {
  const source = repoSource(FILES);
  return specFacts({ ...source, runs: { ...source.runs, ...runs }, ...over });
};
const specAt = (path: string, ...of: Parameters<typeof factsOf>) => {
  const found = factsOf(...of).files.find((f) => f.path === path);
  if (found === undefined) throw new Error(`no spec ${path}`);
  return found;
};

describe("which specs there are", () => {
  it("gives each spec its text and the file it compiles to", () => {
    const { target, source } = specAt("never/CLAUDE.md.spec.ts");
    expect([target, source()]).toEqual(["never/CLAUDE.md", "never compiled"]);
  });

  it("gives a spec that cannot be read no text", () => {
    const { view } = repoSource(FILES);
    const blind = { ...view, read: () => ({ kind: "missing" }) as const };
    expect(specAt(ROOT_SPEC, {}, { view: blind }).source()).toBe("");
  });

  it("leaves out an installed package's and what the config excludes", () => {
    const excludes = excludeSet("/repo", ["never"]);
    expect(factsOf({}, { excludes }).files.map((f) => f.path)).toEqual([
      ROOT_SPEC,
    ]);
  });

  it("knows the specs behind the files the run was asked about", () => {
    const askedBy = (named: readonly string[] | null) =>
      factsOf({}, { named: named?.map(inRepo) ?? null })
        .files.filter((f) => f.asked)
        .map((f) => f.path);
    expect(askedBy(null)).toHaveLength(2);
    expect(askedBy(["never/CLAUDE.md"])).toEqual(["never/CLAUDE.md.spec.ts"]);
    // Guards: a file compiled from a spec that is not beside it.
    expect(askedBy(["sub/AGENTS.md"])).toEqual([ROOT_SPEC]);
  });
});

describe("what running a spec gives", () => {
  it("compiles again only what was compiled once", async () => {
    const compile = () => Promise.resolve(DEAD);
    expect(await specAt(ROOT_SPEC, { compile }).compiled()).toEqual(DEAD);
    const never = specAt("never/CLAUDE.md.spec.ts", { compile });
    expect(await never.compiled()).toBeNull();
  });

  it("pairs the rules that say nearly the same, and loads the others' specs too", async () => {
    const text = "Always run the whole test suite before you push a commit.";
    const rules = {
      a: { _kind: "guidance", text },
      b: { _kind: "guidance", text },
    } as const;
    const load = (path: string) =>
      Promise.resolve(path === ROOT_SPEC ? instructionFile({ rules }) : null);
    const near = await specAt(ROOT_SPEC, { load }).similarRules();
    expect(near).toMatchObject([{ a: "a", b: "b" }]);
    const none = specAt("never/CLAUDE.md.spec.ts", { load });
    expect(await none.similarRules()).toEqual([]);
    expect(await factsOf({ load }).loaded()).toHaveLength(1);
  });

  it("runs each spec once, and never two at a time", async () => {
    // Guards: a load's time limit counting while another spec is running.
    const seen: string[] = [];
    const load = async (path: string) => {
      seen.push(`start ${path}`);
      await Promise.resolve();
      seen.push(`end ${path}`);
      return null;
    };
    const { files, loaded } = factsOf({ load });
    await Promise.all([...files.map((f) => f.similarRules()), loaded()]);
    expect(seen).toEqual(
      files.flatMap(({ path }) => [`start ${path}`, `end ${path}`]),
    );
  });
});
