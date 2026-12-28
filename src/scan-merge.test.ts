/**
 * The merge holds for any number of harnesses (vitest, unit tier, nothing
 * spawned): three made-up ones beside the registered ones, in every order and
 * every grouping, so nothing here is true only of a pair.
 */
import { map } from "remeda";
import { afterEach, describe, expect, it } from "vitest";

import { mapView } from "./core/map-view.js";
import { foldersOf } from "./core/layout-lists.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import { cleanupTmpDir } from "./core/test-utils.js";
import {
  chosenOf,
  mergeList,
  type FromHarness,
  type ListRule,
} from "./scan-merge-list.js";
import { type RealFiles } from "./same-file.js";
import { settled } from "./scan-report-compare.js";
import { mergeScans } from "./scan-merge.js";
import { scanPlugin, type HarnessScan, type ScanReport } from "./scan.js";
import {
  heldBy,
  madeUp,
  ordersOf,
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

const [base] = REGISTERED;
const one = madeUp(base, "one");
const two = madeUp(base, "two");
const three = madeUp(base, "three");
const THREE = [one, two, three] as const;
const AGENT =
  "---\nname: a\ndescription: An agent of the repository\n---\nBody\n";

/** `link` leads to `file`; every other path is itself. */
const FILES: RealFiles = {
  real: (path) => (path === "link" ? "file" : path),
  linked: (path) => path === "link",
  paths: (path) => [path],
};

describe("three harnesses", () => {
  it("give an item two of them share only those two names", () => {
    // Guards: "shared" meaning every harness, or every harness but the first.
    const dir = repo({
      files: {
        [skillAt(one, "pair").file]: skillText("pair"),
        [skillAt(two, "alone").file]: skillText("alone"),
        "all/SKILL.md": skillText("all"),
      },
      links: {
        [skillAt(three, "pair").dir]: skillAt(one, "pair").dir,
        ...Object.fromEntries(THREE.map((h) => [skillAt(h, "all").dir, "all"])),
      },
    });
    const held = new Map(heldBy(scanUnder(dir, THREE).skills));
    expect(held).toEqual(
      new Map([
        ["pair", ["one", "three"]],
        ["alone", ["two"]],
        ["all", ["one", "three", "two"]],
      ]),
    );
  });
});

describe("the report of three harnesses", () => {
  it("calls a folder unread only when all three leave it unread", () => {
    // Guards: an "all" claim that two of three are enough for.
    const dir = repo({
      files: { [skillAt(three, "x").file]: skillText("x") },
    });
    const unread = (r: ScanReport) => r.unclaimedSurfaces.map((u) => u.dir);
    expect(unread(scanUnder(dir, [one, two]))).toHaveLength(1);
    for (const order of ordersOf(THREE))
      expect(unread(scanUnder(dir, order))).toEqual([]);
  });

  it("says nothing loads only when all three load nothing", () => {
    // Guards: two empty readings outvoting the one that loaded a skill.
    const files = { [skillAt(three, "x").file]: skillText("x") };
    const dir = repo({ files });
    expect(scanUnder(dir, [one, two]).warnings).toHaveLength(1);
    expect(scanUnder(dir, THREE).warnings).toEqual([]);
  });

  it("reads the same in every order", () => {
    // Guards: a reading picked because its harness was scanned first.
    const dir = repo({
      files: {
        [skillAt(one, "own").file]: skillText("own"),
        [skillAt(two, "own").file]: skillText("own"),
        "all/SKILL.md": skillText("all", "allowed-tools: Read, Bash\n"),
      },
      links: Object.fromEntries(
        THREE.map((h) => [skillAt(h, "all").dir, "all"]),
      ),
    });
    // Compared as written, so the order of every list counts too.
    const said = ordersOf(THREE).map((o) => settled(scanUnder(dir, o)));
    for (const report of said) expect(report).toEqual(said[0]);
  });
});

// ─── what one harness of three knows ───────────────────────────────────────────

describe("a fact only one of three scans has", () => {
  const scan = scanPlugin(
    mapView(
      {
        ...PLUGIN_MANIFEST,
        [`${foldersOf(base.layout, "agent", "plugin").at(0)?.dir ?? "agents"}/a.md`]:
          AGENT,
      },
      "/repo",
    ),
    base.layout,
    base.dialect,
  );
  const merged = (own: Partial<HarnessScan>) =>
    ordersOf([
      { harness: "a", item: { ...scan, agents: [] } },
      { harness: "b", item: { ...scan, agents: [], ...own } },
      { harness: "c", item: { ...scan, agents: [] } },
    ]).map((order) => mergeScans(FILES, order));

  it("is there: an MCP server, a language server, a test suite", () => {
    // Guards: the first harness's answer standing for all of them.
    const has = { mcp: true, lsp: true, ownTestSignal: true };
    for (const report of merged(has)) expect(report).toMatchObject(has);
    for (const report of merged({ mcp: false })) expect(report.mcp).toBe(false);
  });

  it("keeps a file no harness loads, and drops it once one does", () => {
    // Guards: "not loaded" printed beside the agent another harness loaded from that file.
    const notLoadedAgents = scan.agents.map((a) => ({
      path: a.path,
      message: "not loaded",
    }));
    expect(notLoadedAgents).toHaveLength(1);
    for (const report of merged({ notLoadedAgents }))
      expect(report.notLoadedAgents).toEqual(
        notLoadedAgents.map((n) => ({ ...n, harnesses: ["b"] })),
      );
    const loads = { harness: "d", item: scan };
    const both = mergeScans(FILES, [
      loads,
      { harness: "b", item: { ...scan, agents: [], notLoadedAgents } },
    ]);
    expect(both.notLoadedAgents).toEqual([]);
  });
});

// ─── one list, every order and every grouping ──────────────────────────────────

/** A verdict on a file: ranked, so the harnesses can disagree about it. */
interface Verdict {
  readonly path: string;
  readonly bad: number;
  /** Words that decide nothing: neither the identity nor the rank. */
  readonly said?: string;
}

const RULE: ListRule<Verdict> = {
  files: (v) => [v.path],
  about: () => [],
  rank: (v) => v.bad,
};
const READ: NonEmpty<FromHarness<NonEmpty<Verdict>>> = [
  { harness: "a", item: [{ path: "link", bad: 1 }] },
  { harness: "b", item: [{ path: "file", bad: 1 }] },
  {
    harness: "c",
    item: [
      { path: "file", bad: 0 },
      { path: "other", bad: 0 },
    ],
  },
];

describe("one list of three harnesses", () => {
  it("shows the worst verdict, at the real file, in every order", () => {
    // Guards: the last reading winning, or the link's spelling.
    for (const order of ordersOf(READ))
      expect(new Set(mergeList<Verdict>(FILES, order, RULE))).toEqual(
        new Set([
          { path: "file", bad: 1, harnesses: ["a", "b", "c"] },
          { path: "other", bad: 0, harnesses: ["c"] },
        ]),
      );
  });

  it("shows the same reading however the readings are grouped", () => {
    // Guards: a tie broken by position, which a merge of merges would expose.
    const pick = (a: Verdict, b: Verdict) => chosenOf(FILES, RULE, [a, b]);
    for (const order of ordersOf(READ)) {
      const read = map(order, (h) => h.item[0]);
      const fromLeft = read.reduce((a, b) => pick(a, b));
      const fromRight = read.reduceRight((b, a) => pick(a, b));
      expect(fromLeft).toEqual(fromRight);
      expect(fromLeft).toEqual(chosenOf(FILES, RULE, read));
    }
  });

  it("shows the same one of three equally bad readings in every order", () => {
    // Guards: a tie broken by which harness was read first.
    const said = (harness: string) => ({
      harness,
      item: [{ path: "file", bad: 1, said: harness }] as const,
    });
    const shown = ordersOf([said("a"), said("b"), said("c")]).map((order) =>
      mergeList<Verdict>(FILES, order, RULE),
    );
    for (const list of shown) expect(list).toEqual(shown[0]);
  });

  it("keeps an entry one harness lists twice as two", () => {
    // Guards: a repeat inside one harness swallowed as if two harnesses agreed.
    const twice = [
      { path: "file", bad: 0 },
      { path: "file", bad: 0 },
    ] as const;
    const merged = mergeList<Verdict>(
      FILES,
      [
        { harness: "a", item: twice },
        { harness: "b", item: [twice[0]] },
      ],
      RULE,
    );
    expect(merged.map((m) => m.harnesses)).toEqual([["a", "b"], ["a"]]);
  });
});
