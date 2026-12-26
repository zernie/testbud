/**
 * What must hold for a repository of any shape, over repositories made at
 * random from a seed (`./testing/repo-mix.test-support.ts`), read by each
 * harness alone and by both: nothing it holds is dropped in silence, and
 * nothing testbud does not know is said as if it did.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { range } from "remeda";
import { describe, expect, it } from "vitest";

import { planAudit } from "./audit-plan.js";
import { auditScore, formatAuditScore } from "./audit-score.js";
import { auditTarget } from "./audit-target.js";
import { checkedCoverage } from "./checked-files.js";
import { mapNonEmpty } from "./core/harness-evidence.js";
import { mapView } from "./core/map-view.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { coverageLines } from "./coverage-lines.js";
import { excludeSet } from "./exclude.js";
import { withoutRoots } from "./harness-selection.js";
import { diskView } from "./host/disk-view.io.js";
import { repoSetups } from "./repo-setups.js";
import { scanHarnesses } from "./scan-harnesses.js";
import type { OtherSetup, SetupOrigin } from "./setup.js";
import {
  filesOf,
  mixOf,
  type RepoMix,
} from "./testing/repo-mix.test-support.js";
import { owning, sharing } from "./testing/setup-files.test-support.js";

const READERS = [[owning], [sharing], [owning, sharing]] as const;
const CASES = range(0, 60).flatMap((seed) =>
  READERS.map((readers) => ({
    seed,
    readers,
    names: readers.map((r) => r.name).join(" + "),
    mix: mixOf(seed),
  })),
);
type Readers = (typeof READERS)[number];

const layoutsOf = (readers: Readers) => readers.map((r) => r.layout);
const setupsIn = (mix: RepoMix, readers: Readers) =>
  repoSetups(mapView(filesOf(mix), "/r"), { layouts: layoutsOf(readers) });
const scanned = (mix: RepoMix, [first, ...rest]: Readers) =>
  scanHarnesses(mapView(filesOf(mix), "/r"), [
    { ...first, roots: [] },
    ...rest.map((r) => ({ ...r, roots: [] })),
  ]);

const hasOrigin = ({ origins }: OtherSetup, kind: SetupOrigin["kind"]) =>
  origins.some((o) => o.kind === kind);

const isInside = (path: string, dirs: readonly string[]): boolean =>
  dirs.some((dir) => path.startsWith(`${dir}/`));

/** Whether a reader of the run knows what a plugin is. */
const readsPlugins = (readers: Readers): boolean =>
  readers.some((r) => r === owning);

it("the mixes hold every part, and lack it", () => {
  const mixes = range(0, 60).map(mixOf);
  // Guards: a generator that stopped making the case a test below is about.
  expect(new Set(mixes.map((m) => m.hasOwn)).size).toBe(2);
  (["listed", "enabled", "nested", "invented"] as const).forEach((part) => {
    expect(mixes.some((m) => m[part].length > 0)).toBe(true);
    expect(mixes.some((m) => m[part].length === 0)).toBe(true);
  });
});

describe.each(CASES)("mix $seed read by $names", ({ mix, readers }) => {
  it("each setup is listed once, with everything that names it", () => {
    const { others } = setupsIn(mix, readers);
    const dirs = others.map((o) => o.dir);
    // Guards: one folder as two setups.
    expect(new Set(dirs).size).toBe(dirs.length);
    const withOrigin = (kind: SetupOrigin["kind"]) =>
      new Set<string>(
        others.filter((o) => hasOrigin(o, kind)).map((o) => o.dir),
      );
    const plugins = readsPlugins(readers) ? mix : { listed: [], enabled: [] };
    // Guards: a listed, switched-on or nested setup dropped in silence.
    expect(withOrigin("listed")).toEqual(new Set(plugins.listed));
    expect(withOrigin("enabled")).toEqual(new Set(plugins.enabled));
    mix.nested.forEach((dir) => {
      expect(withOrigin("nested")).toContain(dir);
    });
    const made = [...mix.nested, ...plugins.listed, ...plugins.enabled];
    // Guards: a setup listed that nobody made.
    expect(dirs.filter((dir) => !made.includes(dir))).toEqual([]);
  });

  it("each setup is reported on, or named beside the report", () => {
    const root = "/r";
    const plan = planAudit({
      dirs: [root],
      single: false,
      readers: mapNonEmpty(readers, withoutRoots),
      excludes: excludeSet(root, []),
      viewOf: () => mapView(filesOf(mix), root),
      hasFiles: () => mix.hasOwn,
    });
    const reported = plan.kind === "one" ? [plan.dir] : plan.dirs;
    const named = plan.beside.setups.map((s) => join(root, s.dir));
    const all = setupsIn(mix, readers).others.map((s) => join(root, s.dir));
    // Guards: a setup neither graded nor named, for any kind of report.
    const said = [...reported, ...named].filter((dir) => dir !== root);
    expect(said).toHaveLength(all.length);
    expect(new Set(said)).toEqual(new Set(all));
  });

  it("the project's own files are in the report, or named by it", () => {
    const target = auditTarget(setupsIn(mix, readers), () => mix.hasOwn);
    // Guards: the project dropped for the plugins it lists.
    expect(target.kind === "plugin" && mix.hasOwn).toBe(false);
    if (target.kind === "ranking")
      expect(target.hasOwnProject).toBe(mix.hasOwn);
  });
});

describe.each(CASES)("the scan of mix $seed by $names", ({ mix, readers }) => {
  it("a folder is called unread only where nothing accounts for it", () => {
    const { skipped } = checkedCoverage(scanned(mix, readers));
    const unread = skipped
      .filter((s) => s.reason === "unread-folder")
      .map((s) => s.path);
    const plugins = readsPlugins(readers)
      ? [...mix.listed, ...mix.enabled]
      : [];
    // Guards: a plugin the repository names, reported as read by nobody.
    expect(unread.filter((path) => isInside(path, plugins))).toEqual([]);
  });

  // Guards: "testbud does not know" turned into a verdict (`folderReader`).
  it("a folder under an invented name is unknown, named, and free", () => {
    const report = scanned(mix, readers);
    const { skipped } = checkedCoverage(report);
    const said = [
      ...coverageLines(checkedCoverage(report)),
      formatAuditScore(auditScore(report)),
    ].join("\n");
    mix.invented.forEach((dir) => {
      expect(skipped).toContainEqual(
        expect.objectContaining({
          reason: "unread-folder",
          unknownFolder: dir,
        }),
      );
      expect(said).toContain(dir);
    });
    expect(said).not.toMatch(/never loaded|never load/u);
    const without = auditScore(scanned({ ...mix, invented: [] }, readers));
    expect(auditScore(report)).toMatchObject({
      overall: without.overall,
      grade: without.grade,
    });
  });
});

it("a map of files and the same files on disk are the same setups", () => {
  range(0, 8).forEach((seed) => {
    const files = filesOf(mixOf(seed));
    const dir = makeTmpDir("repo-mix");
    Object.entries(files).forEach(([rel, text]) => {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    });
    const layouts = [owning.layout, sharing.layout];
    // Guards: the browser demo and the CLI disagreeing about a repository.
    expect(repoSetups(mapView(files, "/r"), { layouts })).toEqual(
      repoSetups(diskView(dir), { layouts }),
    );
    cleanupTmpDir(dir);
  });
});
