/** A caller that only reads gets every harness that may apply, and never a throw. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { mapNonEmpty } from "./core/harness-evidence.js";
import type { PluginLayout } from "./core/layout.js";
import { projectHome, settingsFiles } from "./core/layout-lists.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { withoutRoots } from "./harness-selection.js";
import {
  discoveryLayouts,
  readersAt,
  triggerRouteFor,
} from "./repository-readers.js";
import { readerOf, THREE, thirdHarness } from "./third-harness.test-support.js";

const md = readerOf("CLAUDE.md");
const agents = readerOf("AGENTS.md");

const dirs: string[] = [];
afterEach(() => {
  dirs.splice(0).forEach(cleanupTmpDir);
});

function repo(...files: readonly string[]): string {
  const dir = makeTmpDir("readers");
  dirs.push(dir);
  files.forEach((rel) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), "# x\n");
  });
  return dir;
}

/** The first settings file of a layout. */
const configOf = (layout: PluginLayout): readonly string[] =>
  settingsFiles(layout)
    .slice(0, 1)
    .map((f) => f.path);

const namesAt = (input: Parameters<typeof readersAt>[0]) =>
  readersAt(input).map((h) => h.adapter.name);
const every = ADAPTERS.map((a) => a.name);

describe("readersAt", () => {
  it("a repository several harnesses have files in is read as all of them", () => {
    const root = repo("CLAUDE.md", ...configOf(agents.layout));
    expect(namesAt({ root })).toEqual(every);
  });

  it("the declared harnesses and their roots win over the files", () => {
    const root = repo("CLAUDE.md");
    const declared = { [agents.name]: { roots: [".ai"] } };
    expect(readersAt({ root, declared })).toMatchObject([
      { adapter: { name: agents.name }, roots: [".ai"] },
    ]);
  });

  it("nothing to choose by, or a name nobody has, is every harness and no throw", () => {
    const root = repo();
    expect(namesAt({ root })).toEqual(every);
    // Guards: a misspelt harness in the config fails the edit that was being made.
    expect(namesAt({ root, declared: { nobody: {} } })).toEqual(every);
    expect(namesAt({ root, flag: "nobody" })).toEqual(every);
  });
});

describe("what the readers are handed on as", () => {
  const three = mapNonEmpty(THREE, withoutRoots);

  it("a discovery reads every layout", () => {
    expect(discoveryLayouts(three).harnesses).toEqual(
      THREE.map((a) => ({ layout: a.layout, roots: [] })),
    );
  });

  const skillOf = (a: HarnessAdapter) =>
    `${projectHome(a.layout, "skill") ?? ""}/s/SKILL.md`;

  /** `third`, with a skills folder of its own and nothing to run a model with. */
  const undriven: HarnessAdapter = {
    ...thirdHarness,
    claims: (path) => path.startsWith(".third/"),
    harnessTesting: false,
    harnessTest: undefined,
    runtime: undefined,
    modelMock: undefined,
    harnessTestDriver: undefined,
    liveDriver: undefined,
  };
  const readers = mapNonEmpty([md, agents, undriven], withoutRoots);

  it.each([
    { path: skillOf(md), kind: "current" },
    { path: ".third/skills/s/SKILL.md", kind: "none" },
    { path: "docs/s/SKILL.md", kind: "current" },
  ])(
    "$path is measured as the harness that loads it can: $kind",
    async ({ path, kind }) => {
      // Guards: advising an eval on a harness that never loads the skill.
      expect((await triggerRouteFor(path, readers)).kind).toBe(kind);
    },
  );
});
