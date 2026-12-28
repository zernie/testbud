/**
 * One repository, scanned under every harness that reads it (vitest, unit tier,
 * nothing spawned): what is one item and what is two, whose finding is whose,
 * and that one harness alone gives exactly the facts of its own scan.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { omit, pick } from "remeda";
import { afterEach, describe, expect, it } from "vitest";

import { cleanupTmpDir, REPO_ROOT } from "./core/test-utils.js";
import { foldersOf } from "./core/layout-lists.js";
import { diskView } from "./host/disk-view.io.js";
import { scanPlugin, type HarnessScan, type ScanReport } from "./scan.js";
import { scanFiles } from "./scan-files.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import {
  canonical,
  factsOf,
  heldBy,
  madeUp,
  ordersOf,
  readBy,
  REGISTERED,
  repoOnDisk,
  scanUnder,
  skillAt,
  skillText,
  type RepoOnDisk,
} from "./testing/shared-repo.test-support.js";
import { PLUGIN_MANIFEST } from "./testing/plugin-dir.test-support.js";

const dirs: string[] = [];
afterEach(() => {
  dirs.splice(0).forEach(cleanupTmpDir);
});
const repo = (r: RepoOnDisk): string => {
  const dir = repoOnDisk(r);
  dirs.push(dir);
  return dir;
};

const names = REGISTERED.map((h) => h.layout.name);
const inOrder = (list: readonly string[]): readonly string[] =>
  [...list].sort((a, b) => a.localeCompare(b));
const [first] = REGISTERED;
const others = REGISTERED.slice(1);

/** One real skill, and a link to its folder from every other harness's. */
const LINKED: RepoOnDisk = {
  files: { [skillAt(first, "shared").file]: skillText("shared") },
  links: Object.fromEntries(
    others.map((h) => [skillAt(h, "shared").dir, skillAt(first, "shared").dir]),
  ),
};

/** The same skill, written out in every harness's own folder. */
const COPIED: RepoOnDisk = {
  files: Object.fromEntries(
    REGISTERED.map((h) => [skillAt(h, "shared").file, skillText("shared")]),
  ),
};

describe("a skill every harness reads", () => {
  it("is one item with every name when the folders are links", () => {
    // Guards: a linked skills folder counted once per harness.
    const report = scanUnder(repo(LINKED), REGISTERED);
    expect(heldBy(report.skills)).toEqual([["shared", inOrder(names)]]);
    expect([report.evaluable, report.untested]).toEqual([1, 1]);
  });

  it("is one item when the folders hold copies, until one is edited", () => {
    // Guards: a skill a sync tool wrote out for each harness counted per copy.
    const same = scanUnder(repo(COPIED), REGISTERED);
    expect(heldBy(same.skills)).toEqual([["shared", inOrder(names)]]);
    expect(same.evaluable).toBe(1);
    // Guards: an edited copy hidden behind the one that was not.
    const { file } = skillAt(first, "shared");
    const edited = `${skillText("shared")}\nEdited here only.\n`;
    const files = { ...COPIED.files, [file]: edited };
    expect(scanUnder(repo({ files }), REGISTERED).evaluable).toBe(2);
  });
});

describe("one file two layouts keep under different names", () => {
  // Same dialect and folder; the second also has a home of its own, so the
  // loader files the root folder's skill under that home's name.
  const [rootSkills] = foldersOf(first.layout, "skill", "plugin");
  const plain = readBy({
    ...first,
    layout: { ...first.layout, surfaces: { skill: [rootSkills] } },
  });
  const relocating = readBy({
    ...first,
    layout: {
      ...first.layout,
      name: "relocating",
      surfaces: {
        skill: [{ dir: ".mirror/skills", scope: "project" }, rootSkills],
      },
    },
  });

  it("is still one skill", () => {
    // Guards: the merge keyed on the name a harness files the skill under.
    const file = `${rootSkills.dir}/alpha/SKILL.md`;
    const dir = repo({
      files: { ...PLUGIN_MANIFEST, [file]: skillText("alpha") },
    });
    const { skills } = scanUnder(dir, [plain, relocating]);
    expect(heldBy(skills)).toEqual([
      ["alpha", [first.layout.name, "relocating"]],
    ]);
  });
});

describe("what one harness finds", () => {
  it("names only the harness it holds for", () => {
    // Guards: a finding about one harness's file reported as everyone's.
    const files = Object.fromEntries(
      REGISTERED.map((h) => [
        skillAt(h, `of-${h.layout.name}`).file,
        `---\nname: of-${h.layout.name}\n---\nbody\n`,
      ]),
    );
    const { skillMetaIssues, frontmatterIssues } = scanUnder(
      repo({ files }),
      REGISTERED,
    );
    const found = [...skillMetaIssues, ...frontmatterIssues];
    expect(found.length).toBeGreaterThan(0);
    for (const { path, harnesses } of found)
      expect(harnesses).toEqual(names.filter((n) => path.includes(`of-${n}`)));
  });

  it("keeps the worse verdict of a skill two harnesses judge differently", () => {
    // Guards: the harness that ignores a field hiding what the other obeys.
    const dir = repo(LINKED);
    const alone = REGISTERED.flatMap((h) => scanUnder(dir, [h]).skills);
    const worst = alone.find((s) => s.trifecta !== null)?.trifecta ?? null;
    const [merged] = scanUnder(dir, REGISTERED).skills;
    expect(worst).not.toBeNull();
    expect(merged?.trifecta).toEqual(worst);
  });

  it("keeps each harness's instructions in its own unit", () => {
    // Guards: a budget in characters and one in bytes folded into one number.
    const dir = repo({
      files: Object.fromEntries(
        REGISTERED.map((h) => [h.layout.instructionFile, "# Rules — é\n"]),
      ),
    });
    const { harnesses } = scanUnder(dir, REGISTERED);
    expect(harnesses.map((h) => [h.name, h.instructions?.file])).toEqual(
      REGISTERED.map((h) => [h.layout.name, h.layout.instructionFile]),
    );
    for (const [i, h] of harnesses.entries()) {
      const own = scanUnder(dir, [REGISTERED[i] ?? first]).harnesses[0];
      expect(canonical(h)).toBe(canonical(own));
    }
  });
});

describe("a claim about the whole repository", () => {
  const extra = madeUp(first, "elsewhere");
  const dirsOf = (r: ScanReport) => r.unclaimedSurfaces.map((u) => u.dir);

  it("is dropped as soon as one harness reads the folder", () => {
    // Guards: "no harness reads this" printed about a folder one of them reads.
    const dir = repo({
      files: {
        [skillAt(first, "a").file]: skillText("a"),
        [skillAt(extra, "b").file]: skillText("b"),
      },
    });
    expect(dirsOf(scanUnder(dir, REGISTERED))).toHaveLength(1);
    expect(dirsOf(scanUnder(dir, [...REGISTERED, extra]))).toEqual([]);
  });

  it("says nothing loads only when nothing loads anywhere", () => {
    // Guards: "nothing loadable" beside a harness that loaded a skill.
    const empty = scanUnder(repo({ files: { "a.txt": "" } }), REGISTERED);
    expect(empty.warnings.map((w) => w.harnesses)).toEqual([inOrder(names)]);
    const one = { files: { [skillAt(first, "a").file]: skillText("a") } };
    expect(scanUnder(repo(one), REGISTERED).warnings).toEqual([]);
  });
});

it("says the same whatever order the harnesses are read in", () => {
  // Guards: the first harness read deciding which reading of a file is shown.
  const all = [
    ...REGISTERED,
    madeUp(first, "extra"),
  ] as const satisfies readonly unknown[];
  const linked = Object.fromEntries(
    all.slice(1).map((h) => [skillAt(h, "linked").dir, "linked"]),
  );
  const dir = repo({
    files: {
      ...COPIED.files,
      "linked/SKILL.md": skillText("linked", "allowed-tools: Read, Bash\n"),
    },
    links: linked,
  });
  const said = ordersOf(all).map((order) =>
    factsOf(scanUnder(dir, order)).join("\n"),
  );
  expect(new Set(said).size).toBe(1);
});

// ─── one harness: the merged report says what its own scan says ────────────────

const DOGFOOD = join(REPO_ROOT, "test", "dogfood");
const CORPUS = readdirSync(DOGFOOD, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => join(DOGFOOD, e.name));

/** Every `harnesses` list in a value, however deep. */
function namesIn(value: unknown): readonly unknown[] {
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([k, v]) =>
    k === "harnesses" ? [v] : namesIn(v),
  );
}

/** A value without any `harnesses` list. */
const unnamed = (value: unknown): string =>
  canonical(
    JSON.parse(
      JSON.stringify(value, (k, v: unknown) =>
        k === "harnesses" ? undefined : v,
      ),
    ),
  );

/** What a report keeps per harness. */
const PER_HARNESS = [
  "instructions",
  "instructionWeight",
  "alwaysLoaded",
  "onDemand",
] as const;

/** One harness's own scan, in the fields the merged report spells it with. */
function asMerged(scan: HarnessScan): object {
  const facts = omit(scan, ["counted", ...PER_HARNESS]);
  return {
    vocabularyNotes: [],
    notLoadedAgents: [],
    deprecatedKeyFiles: [],
    skillRefIssues: [],
    lsp: false,
    ownTestSignal: false,
    ...facts,
    agents: scan.agents.map((a) => ({ toolNotes: [], ...a })),
    deadReferences: scan.deadReferences(),
    warnings: scan.warnings.map((message) => ({ message })),
  };
}

sharedSuite("one harness's scan, merged with nothing", (adapter) => {
  it("states every fact of the scan itself, over the vendored corpus", () => {
    // Guards: a field the merge drops, rewrites or reorders for one harness.
    for (const dir of CORPUS) {
      const own = scanPlugin(diskView(dir), adapter.layout, adapter.dialect);
      const { harnesses, ...merged } = scanUnder(dir, [readBy(adapter)]);
      const facts = { ...merged, deadReferences: merged.deadReferences() };
      expect(unnamed(facts), dir).toBe(unnamed(asMerged(own)));
      expect(harnesses.map((h) => h.name)).toEqual([adapter.name]);
      expect(canonical(pick(harnesses[0], PER_HARNESS))).toBe(
        canonical(pick(own, PER_HARNESS)),
      );
      for (const held of namesIn(facts)) expect(held).toEqual([adapter.name]);
    }
  });

  it("is what the in-browser scan returns", () => {
    // Guards: the browser door handing out an unmerged report.
    const file = skillAt(adapter, "a").file;
    const { skills } = scanFiles(
      { [file]: skillText("a") },
      adapter.layout,
      adapter.dialect,
    );
    expect(heldBy(skills)).toEqual([["a", [adapter.name]]]);
  });
});
