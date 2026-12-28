/**
 * What a scan says about each repository of `surface-corpus.test-support.ts`,
 * under every harness and under all of them, byte for byte.
 *
 * `test/golden/surface-corpus.json` was written by the scanner from BEFORE
 * skills, agents and commands were read as records, so it holds this one to
 * what users saw. Per scan it keeps a hash of the whole report, which decides,
 * and the fields that differ from a repository with no surface, which say what
 * moved. The rows about how deep a skill sits ("nested skills", "a skill in the
 * folder itself", "a hidden skill") hold what the agents themselves load, which
 * `loading-oracle.binary.test.ts` asks them. So do the rows of a plugin's folders in a
 * repository that is no plugin.
 *
 * Four headers are read differently on purpose; the file still holds the old
 * reading and the tests below say what each became. Regenerating
 * (`UPDATE_SCAN_GOLDEN=1`) drops that record, so do it only in a change that
 * means to move something, and empty those lists with it.
 */
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { isDeepEqual, map, mapKeys, mapValues, omitBy, pickBy } from "remeda";
import { afterAll, describe, expect, it } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import type { SurfaceKind } from "./core/layout.js";
import type {
  DiscoverInput,
  ParseInput,
  SurfaceRecord,
} from "./core/surface-source.js";
import { cleanupTmpDir, REPO_ROOT } from "./core/test-utils.js";
import { excludeSet } from "./exclude.js";
import { diskView } from "./host/disk-view.io.js";
import { scanHarnesses, type HarnessToScan } from "./scan-harnesses.js";
import { settled, stabilize } from "./scan-report-compare.js";
import { findUntestedSurfaces } from "./test-coverage.js";
import { readBy, repoOnDisk } from "./testing/shared-repo.test-support.js";
import {
  CORPUS,
  type CorpusRepo,
} from "./testing/surface-corpus.test-support.js";

const GOLDEN = join(REPO_ROOT, "test", "golden", "surface-corpus.json");
const UPDATE = process.env.UPDATE_SCAN_GOLDEN === "1";

type Readers = NonEmpty<HarnessToScan>;
const READERS: Readonly<Record<string, Readers>> = {
  ...Object.fromEntries(ADAPTERS.map((a) => [a.name, [readBy(a)]] as const)),
  all: map(ADAPTERS, readBy),
};

/** What one scan says: every byte of it, and by field. */
interface Said {
  readonly text: string;
  readonly report: Readonly<Record<string, unknown>>;
}

/** Lists added since the file was written; no repository here has a hook. */
const ADDED_SINCE = ["declaredHooks"];
const isEmptyNewList = (value: unknown, key: string): boolean =>
  ADDED_SINCE.includes(key) && isDeepEqual(value, []);

/** One report and one coverage answer over a repository on disk. */
function said(dir: string, repo: CorpusRepo, readers: Readers): Said {
  const { roots = [], exclude = [] } = repo;
  const root = join(dir, "repo");
  const view = diskView(root);
  const read = map(readers, (r) => ({ ...r, roots }));
  const excludes = excludeSet(root, exclude);
  const scan = scanHarnesses(view, read, { excludes });
  const coverage = findUntestedSurfaces(view, {
    basePath: root,
    layout: read[0].layout,
    harnesses: read,
    excludes,
  });
  const report = {
    ...omitBy(stabilize(settled(scan)), isEmptyNewList),
    coverage,
  };
  return { text: textOf(report, dir), report };
}

/** JSON with the machine's own folder taken out. */
const textOf = (value: unknown, dir: string): string =>
  JSON.stringify(value).replaceAll(realpathSync(dir), "<TMP>");

const inRepo = (paths: Readonly<Record<string, string>> = {}) =>
  mapKeys(paths, (path) => join("repo", path));

const work = CORPUS.map((repo) => ({
  repo,
  dir: repoOnDisk({
    files: inRepo(repo.files),
    links: mapValues(inRepo(repo.links), (to) => join("repo", to)),
  }),
}));
afterAll(() => {
  for (const { dir } of work) cleanupTmpDir(dir);
});

/**
 * Headers the old scanner took for hidden, or missed: `disable-model-invocation`
 * hides a skill only as the header's boolean `true`. Each now scans, byte for
 * byte, as the header that says the same thing plainly.
 */
const NOW_READ_AS: Readonly<Record<string, string>> = {
  "header: hidden, a string": "header: plain",
  "header: hidden, in the body": "header: plain",
  "header: hidden, capitalized": "header: hidden, true",
};

/** A refused header behind a comment: the old scanner took it for the text. */
const HEADER_AS_TEXT = "header: dropped, after a comment";
const TEXT = "Read the diff, then say what is wrong with it.";
const describedAs = (text: string): string =>
  `"hasDescription":true,"description":"${text}"`;
const asItWas = (name: string, text: string): string =>
  name === HEADER_AS_TEXT
    ? text.replaceAll(
        describedAs(TEXT),
        describedAs(`<!-- c --> --- name: [ a --- ${TEXT}`),
      )
    : text;

const hash = (text: string): string =>
  createHash("sha256").update(text).digest("hex").slice(0, 16);

/** Fields only the hash holds: long, and each moves together with one kept. */
const HASHED_ONLY = ["trifectaFindings", "harnesses", "coverage"];

/** One line per repository, so a change is read as the scans it moved. */
function pinned(reader: string, readers: Readers): readonly string[] {
  const scans = work.map(({ repo, dir }) => ({
    name: repo.name,
    dir,
    ...said(dir, repo, readers),
  }));
  const nothing = scans.find((s) => s.name === "no surface")?.report ?? {};
  return scans.map(({ name, dir, text, report }) => {
    const says = pickBy(
      report,
      (v, key) => !HASHED_ONLY.includes(key) && !isDeepEqual(v, nothing[key]),
    );
    const line = textOf([reader, name, hash(asItWas(name, text)), says], dir);
    return asItWas(name, line);
  });
}

if (UPDATE) {
  const all = Object.entries(READERS).flatMap(([name, r]) => pinned(name, r));
  writeFileSync(GOLDEN, `[\n${all.join(",\n")}\n]\n`);
}
const GOLDEN_LINES = readFileSync(GOLDEN, "utf-8").split(/,?\n/);
const lineOf = (reader: string, name: string): string =>
  GOLDEN_LINES.find((l) => l.startsWith(`["${reader}","${name}",`)) ?? "";

/** What a repository must read as: its own line, or the one it moved to. */
const expected = (reader: string, name: string): string =>
  lineOf(reader, NOW_READ_AS[name] ?? name).replace(
    JSON.stringify(NOW_READ_AS[name] ?? name),
    JSON.stringify(name),
  );

/**
 * An adapter that finds and reads its surfaces itself, and gives the default
 * answer; one that finds a kind its own way already keeps doing so.
 */
const asItsOwn = (reader: HarnessToScan): HarnessToScan => {
  const own = reader.layout.experimental_sources;
  const source = (kind: SurfaceKind) => ({
    discover: (input: DiscoverInput) =>
      (own?.[kind]?.discover?.(input) ?? input.listed).map((f) => ({ ...f })),
    parse: <R extends SurfaceRecord>({ asMarkdown }: ParseInput<R>): R => ({
      ...asMarkdown(),
    }),
  });
  return {
    ...reader,
    layout: {
      ...reader.layout,
      experimental_sources: {
        skill: source("skill"),
        agent: source("agent"),
        command: source("command"),
      },
    },
  };
};

describe.each(Object.entries(READERS))("the corpus under %s", (name, r) => {
  // Guards: a finding, a count, a path or an order that moved for a repository users have.
  it("reads as it is pinned", () => {
    expect(pinned(name, r)).toEqual(
      CORPUS.map((repo) => expected(name, repo.name)),
    );
  });

  // Guards: a second way to read surfaces, taken only by an adapter with a source.
  it("reads the same through a source that gives the default answer", () => {
    for (const { repo, dir } of work)
      expect(said(dir, repo, map(r, asItsOwn)).text, repo.name).toBe(
        said(dir, repo, r).text,
      );
  });

  it("four headers read differently from before, and no other", () => {
    const moved = Object.keys(NOW_READ_AS).filter(
      (shape) => lineOf(name, shape) !== expected(name, shape),
    );
    expect(moved).toEqual(Object.keys(NOW_READ_AS));
    expect(lineOf(name, HEADER_AS_TEXT)).toContain("--- name: [ a ---");
  });
});
