/**
 * Bake the site's featured demo reports (`site/src/demo/reports/*.json`) from the
 * real CLI, for the demos `site/src/demo/reports/sources.ts` names, at the commits
 * `test/real-repos/repos.json` pins, and record each
 * report's hash in `bake.lock.json`. A report is what `testbud audit <dir> --json`
 * printed, after prettier, minus `meta.host`: that field describes the machine
 * that ran the bake (is a sandbox installed here?), not the tree, so keeping it
 * would make every report differ between a laptop and CI. Nothing else is edited.
 * Beside each report goes `<name>.txt`: the default screen a plain
 * `testbud audit <dir>` printed for the same tree, colour codes included.
 *
 *   npm run bake:demos -w site             re-bake every demo (network for pinned commits)
 *   npm run bake:demos -w site -- <slug>   re-bake one
 *   tsx scripts/bake-demos.ts --check      offline; run before the browser tests in CI
 *
 * Run a bake after `npm run build` at the repo root, when a demo moves to a new
 * commit, or when `--check` says a report is stale (a schema bump, a scoring change).
 * `--check` re-bakes the vendored demos and compares bytes; a pinned-commit demo it
 * can only hold to its lock (hash + commit), so a scoring change that leaves its
 * schema alone shows up there only when someone re-bakes it.
 *
 * A whole repository comes from the folder `npm run test:real-repos` keeps, which
 * has its files of 1 MB and more empty.
 *
 * Every tree is audited as `<tmp>/<name>` from `<tmp>`, so the report's `meta.dir`
 * and fix commands read the same on every machine. The audit is a read: without
 * the consent prompt (`--json` never asks) it runs no code from the tree.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { format } from "prettier";
import { z } from "zod";
import {
  DEMO_SOURCES,
  screenFile,
  type DemoSource,
} from "../src/demo/reports/sources.ts";
import {
  cacheDir,
  downloadOne,
} from "../../src/testing/real-repos-download.test-support.ts";
import {
  DOGFOOD,
  readRealRepos,
  realRepo,
} from "../../src/testing/real-repos-list.test-support.ts";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..");
const REPORTS = join(here, "..", "src", "demo", "reports");
const LOCK_FILE = "bake.lock.json";
/** Each example's GitHub star count and the day it was read; the page shows it and never fetches. */
const STARS_FILE = "stars.json";
const CLI = join(ROOT, "dist", "cli.js");

/** The tree a report graded: a stored slice in this repository, or a commit of the whole one. */
type DemoTree =
  | {
      readonly kind: "vendored";
      readonly slice: string;
      /** The agent told to read the slice's root: `"roots": ["."]`, the setting a user would write. */
      readonly readRoot: string | undefined;
    }
  | { readonly kind: "whole"; readonly repo: string; readonly commit: string };

const REAL_REPOS = readRealRepos();

/** Where the list says this demo's files are; a demo the list does not hold throws. */
function treeOf({ slug, repo, slice }: DemoSource): DemoTree {
  const { commit, stored = [] } = realRepo(REAL_REPOS, repo);
  if (slice === undefined) return { kind: "whole", repo, commit };
  const found = stored.find((s) => s.slice === slice);
  if (found === undefined)
    throw new Error(
      `${slug}: test/real-repos/repos.json has no slice ${slice}`,
    );
  return { kind: "vendored", slice, readRoot: found.readRoot };
}

/** The tree as one string, recorded in `bake.lock.json` beside the report's hash. */
function treeId(t: DemoTree): string {
  switch (t.kind) {
    case "vendored": {
      const dir = `test/dogfood/${t.slice}`;
      return t.readRoot === undefined ? dir : `${dir} with its root read`;
    }
    case "whole":
      return `github.com/${t.repo}@${t.commit}`;
  }
}

/** Everything a bake reads besides the CLI itself: a change to any of it needs a re-bake. */
const Inputs = z.object({
  tree: z.string(),
  name: z.string(),
  harness: z.string(),
});
type Inputs = z.infer<typeof Inputs>;
const LockEntry = Inputs.extend({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** The hash of the default screen kept beside the report (`screenFile`). */
  screenSha256: z.string().regex(/^[0-9a-f]{64}$/),
});
type Lock = Record<string, z.infer<typeof LockEntry>>;

function inputsOf(src: DemoSource): Inputs {
  return { tree: treeId(treeOf(src)), name: src.name, harness: src.harness };
}

function describe(i: Inputs): string {
  return `${i.tree} as ${i.name} --harness=${i.harness}`;
}

/** Where a count was read: GitHub's API, or ungh.cc, a public mirror of it, when GitHub refuses. */
const STAR_SOURCES = ["api.github.com", "ungh.cc"] as const;
type StarSource = (typeof STAR_SOURCES)[number];
const StarCount = z.object({
  stars: z.number().int().nonnegative(),
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  via: z.enum(STAR_SOURCES),
});
const Stars = z.record(z.string(), StarCount);
type Stars = z.infer<typeof Stars>;

function readStars(): Stars {
  const path = join(REPORTS, STARS_FILE);
  return existsSync(path)
    ? Stars.parse(JSON.parse(readFileSync(path, "utf-8")))
    : {};
}

/** Why a star count could not be read — each a different fix. */
type StarMiss =
  | { k: "http"; status: number }
  | { k: "network"; message: string }
  | { k: "shape" };

type StarRead = { ok: true; stars: number } | { ok: false; miss: StarMiss };

/** GET `url` and read a star count out of its JSON with `shape`. */
async function readJsonCount(
  url: string,
  headers: Record<string, string>,
  shape: z.ZodType<number>,
): Promise<StarRead> {
  try {
    const res = await fetch(url, { headers });
    if (!res.ok) return { ok: false, miss: { k: "http", status: res.status } };
    const body = shape.safeParse(await res.json());
    return body.success
      ? { ok: true, stars: body.data }
      : { ok: false, miss: { k: "shape" } };
  } catch (e) {
    return {
      ok: false,
      miss: {
        k: "network",
        message: e instanceof Error ? e.message : String(e),
      },
    };
  }
}

const COUNT = z.number().int().nonnegative();

/** Read `repo`'s star count from one source; `GITHUB_TOKEN` lifts GitHub's anonymous limit. */
function readFrom(source: StarSource, repo: string): Promise<StarRead> {
  switch (source) {
    case "api.github.com": {
      const token = process.env.GITHUB_TOKEN;
      return readJsonCount(
        `https://api.github.com/repos/${repo}`,
        {
          Accept: "application/vnd.github+json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        z
          .object({ stargazers_count: COUNT })
          .transform((b) => b.stargazers_count),
      );
    }
    case "ungh.cc":
      return readJsonCount(
        `https://ungh.cc/repos/${repo}`,
        {},
        z
          .object({ repo: z.object({ stars: COUNT }) })
          .transform((b) => b.repo.stars),
      );
  }
}

function describeMiss(m: StarMiss): string {
  switch (m.k) {
    case "http":
      return `GitHub answered ${String(m.status)}${m.status === 403 || m.status === 429 ? " (rate limit or blocked: set GITHUB_TOKEN)" : ""}`;
    case "network":
      return `GitHub unreachable: ${m.message}`;
    case "shape":
      return "GitHub's answer had no star count";
  }
}

/** Refresh the star counts of `chosen`; a failed read keeps the previous count, loudly. */
async function bakeStars(chosen: readonly DemoSource[]): Promise<void> {
  const stars = readStars();
  const today = new Date().toISOString().slice(0, 10);
  for (const src of chosen) {
    const { repo } = src;
    const misses: string[] = [];
    let read = false;
    for (const via of STAR_SOURCES) {
      const got = await readFrom(via, repo);
      if (got.ok) {
        stars[src.slug] = { stars: got.stars, at: today, via };
        read = true;
        break;
      }
      misses.push(`${via}: ${describeMiss(got.miss)}`);
    }
    if (read) continue;
    const kept = stars[src.slug];
    console.warn(
      `bake-demos: WARNING ${src.slug}: star count of ${repo} not read (${misses.join("; ")}); ${kept ? `keeping ${String(kept.stars)} from ${kept.at}` : "the page shows none"}`,
    );
  }
  const sorted = Object.fromEntries(
    Object.entries(stars).sort(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync(
    join(REPORTS, STARS_FILE),
    await format(JSON.stringify(sorted), { parser: "json" }),
  );
}

/** The tmp dir of the bake in flight, removed on Ctrl-C or SIGTERM as well as by `finally`. */
let inFlight: string | undefined;
for (const [signal, code] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const) {
  process.on(signal, () => {
    if (inFlight !== undefined)
      rmSync(inFlight, { recursive: true, force: true });
    process.exit(code);
  });
}

/** Every string value in a parsed JSON document. */
function stringsIn(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(stringsIn);
  if (v !== null && typeof v === "object")
    return Object.values(v).flatMap(stringsIn);
  return [];
}

/** The part of a report `--check` reads; the rest is compared as bytes or by hash. */
const StoredReport = z.object({
  meta: z.object({ schemaVersion: z.number() }),
  score: z.object({
    overall: z.number(),
    cap: z.object({ summed: z.number(), at: z.number() }).optional(),
    categories: z.array(
      z.object({
        key: z.string(),
        score: z.number().nullable(),
        advisory: z.boolean().optional(),
      }),
    ),
  }),
});

function sh(
  cmd: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const r = spawnSync(cmd, args, {
    cwd,
    env,
    encoding: "utf-8",
    maxBuffer: 1 << 28,
  });
  if (r.status !== 0) {
    throw new Error(
      `${cmd} ${args.join(" ")} exited ${r.status}: ${r.stderr.trim()}`,
    );
  }
  return r.stdout;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** Put the tree at `<tmp>/<name>`. */
async function materialise(src: DemoSource, tmp: string): Promise<void> {
  const dest = join(tmp, src.name);
  const copy = (from: string): void => {
    cpSync(from, dest, { recursive: true, verbatimSymlinks: true });
  };
  const t = treeOf(src);
  switch (t.kind) {
    case "vendored":
      copy(join(DOGFOOD, t.slice));
      if (t.readRoot !== undefined)
        writeFileSync(
          join(dest, ".testbudrc.json"),
          JSON.stringify({ harnesses: { [t.readRoot]: { roots: ["."] } } }),
        );
      return;
    case "whole": {
      const got = await downloadOne(t, { into: cacheDir() });
      if (got.kind === "not-run") throw new Error(`${src.slug}: ${got.why}`);
      copy(got.dir);
      return;
    }
  }
}

/** The CLI's JSON without `meta.host`, the baking machine's state (see the header). */
function withoutHost(out: string): string {
  const report = z
    .object({ meta: z.record(z.string(), z.unknown()) })
    .passthrough()
    .parse(JSON.parse(out));
  const meta = Object.fromEntries(
    Object.entries(report.meta).filter(([key]) => key !== "host"),
  );
  return JSON.stringify({ ...report, meta }, null, 2);
}

/** What one bake writes: the report, and the default screen for the same tree. */
interface Baked {
  readonly report: string;
  readonly screen: string;
}

/**
 * The first screen out of a plain `audit`'s output: from the title, which
 * starts with the audited directory's name, to the footer that names
 * `--verbose`. The harness line above it and the notes below are cut; no line
 * is edited.
 */
function firstScreenOf(stdout: string, name: string): string {
  const lines = stdout.split("\n");
  const from = lines.findIndex((l) => l.startsWith(`${name} `));
  const to = lines.findLastIndex((l) =>
    stripVTControlCharacters(l).endsWith("or run with --verbose"),
  );
  if (from === -1 || to < from)
    throw new Error(`${name}: no first screen in what the CLI printed`);
  return lines.slice(from, to + 1).join("\n");
}

/** The files exactly as they are committed: the CLI's JSON, minus the host, through prettier, and its default screen in colour. */
async function bake(src: DemoSource): Promise<Baked> {
  const tmp = mkdtempSync(join(tmpdir(), "testbud-bake-"));
  inFlight = tmp;
  try {
    await materialise(src, tmp);
    const out = sh(
      process.execPath,
      [CLI, "audit", src.name, `--harness=${src.harness}`, "--json"],
      tmp,
    );
    const { NO_COLOR: _, ...env } = process.env;
    const screen = firstScreenOf(
      sh(
        process.execPath,
        [CLI, "audit", src.name, `--harness=${src.harness}`],
        tmp,
        { ...env, FORCE_COLOR: "1" },
      ),
      src.name,
    );
    // Decoded values, not the raw text: JSON escapes a backslash or a quote in a path.
    const local = [tmp, realpathSync(tmp), ROOT];
    const leak = [...stringsIn(JSON.parse(out)), screen].find((v) =>
      local.some((p) => v.includes(p)),
    );
    if (leak !== undefined)
      throw new Error(`${src.slug}: the report contains a local path: ${leak}`);
    return {
      report: await format(withoutHost(out), { parser: "json" }),
      screen,
    };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    inFlight = undefined;
  }
}

/**
 * The lock's well-formed entries. An entry in an older or broken shape is left
 * out, so `--check` reports its report as not baked and a bake rewrites it.
 */
function readLock(): Lock {
  const path = join(REPORTS, LOCK_FILE);
  if (!existsSync(path)) return {};
  const raw = z
    .record(z.string(), z.unknown())
    .parse(JSON.parse(readFileSync(path, "utf-8")));
  return Object.fromEntries(
    Object.entries(raw).flatMap(([file, entry]) => {
      const e = LockEntry.safeParse(entry);
      return e.success ? [[file, e.data] as const] : [];
    }),
  );
}

async function writeLock(lock: Lock): Promise<void> {
  const sorted = Object.fromEntries(
    Object.entries(lock).sort(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync(
    join(REPORTS, LOCK_FILE),
    await format(JSON.stringify(sorted), { parser: "json" }),
  );
}

/** A vendored demo is re-baked offline and compared byte for byte. */
async function rebakeDiffers(
  src: DemoSource,
  committed: Baked,
): Promise<string[]> {
  try {
    const now = await bake(src);
    return now.report === committed.report && now.screen === committed.screen
      ? []
      : [
          `${src.file}: today's CLI prints a different report for ${treeId(treeOf(src))} — ${REBAKE}`,
        ];
  } catch (e) {
    return [
      `${src.file}: could not re-bake — ${e instanceof Error ? e.message : String(e)}`,
    ];
  }
}

const REBAKE =
  "re-bake it with `npm run bake:demos -w site` (never edit the JSON)";

/** Every way the committed demos disagree with sources.ts, the lock or today's engine. */
async function problems(): Promise<string[]> {
  const { AUDIT_SCHEMA_VERSION } = await import(
    pathToFileURL(join(ROOT, "dist", "audit-report.js")).href
  );
  const { ringsAddUp } = await import(
    pathToFileURL(join(ROOT, "dist", "audit-score.js")).href
  );
  const lock = readLock();
  const out: string[] = [];

  const onDisk = readdirSync(REPORTS).filter(
    (f) => f.endsWith(".json") && f !== LOCK_FILE && f !== STARS_FILE,
  );
  const declared = new Set(DEMO_SOURCES.map((s) => s.file));
  for (const f of onDisk) {
    if (!declared.has(f))
      out.push(`${f}: no entry in sources.ts — add one or delete the file`);
  }
  const starred = Stars.safeParse(
    existsSync(join(REPORTS, STARS_FILE))
      ? JSON.parse(readFileSync(join(REPORTS, STARS_FILE), "utf-8"))
      : {},
  );
  if (!starred.success) {
    out.push(`${STARS_FILE}: not { slug: { stars, at } } — ${REBAKE}`);
  } else {
    const slugs = new Set(DEMO_SOURCES.map((s) => s.slug));
    for (const slug of Object.keys(starred.data)) {
      if (!slugs.has(slug))
        out.push(
          `${STARS_FILE}: ${slug} has no entry in sources.ts — ${REBAKE}`,
        );
    }
  }
  for (const f of Object.keys(lock)) {
    if (!declared.has(f))
      out.push(`${LOCK_FILE}: ${f} has no entry in sources.ts — re-bake`);
  }

  for (const src of DEMO_SOURCES) {
    const path = join(REPORTS, src.file);
    if (!existsSync(path)) {
      out.push(`${src.file}: missing — ${REBAKE}`);
      continue;
    }
    const screenPath = join(REPORTS, screenFile(src));
    if (!existsSync(screenPath)) {
      out.push(`${screenFile(src)}: missing — ${REBAKE}`);
      continue;
    }
    const screen = readFileSync(screenPath, "utf-8");
    const text = readFileSync(path, "utf-8");
    const report = StoredReport.parse(JSON.parse(text));
    if (report.meta.schemaVersion !== AUDIT_SCHEMA_VERSION) {
      out.push(
        `${src.file}: schemaVersion ${report.meta.schemaVersion}, the engine writes ${AUDIT_SCHEMA_VERSION} — ${REBAKE}`,
      );
    }
    if (!ringsAddUp(report.score)) {
      out.push(
        `${src.file}: the graded rings do not add up to the grade — ${REBAKE}`,
      );
    }
    const entry = lock[src.file];
    const want = inputsOf(src);
    if (
      entry === undefined ||
      entry.tree !== want.tree ||
      entry.name !== want.name ||
      entry.harness !== want.harness
    ) {
      out.push(`${src.file}: not baked at ${describe(want)} — ${REBAKE}`);
    } else {
      if (entry.sha256 !== sha256(text))
        out.push(`${src.file}: differs from what was baked — ${REBAKE}`);
      if (entry.screenSha256 !== sha256(screen))
        out.push(`${screenFile(src)}: differs from what was baked — ${REBAKE}`);
    }
    if (treeOf(src).kind === "vendored")
      out.push(...(await rebakeDiffers(src, { report: text, screen })));
  }
  return out;
}

async function main(args: readonly string[]): Promise<number> {
  if (!existsSync(CLI)) {
    console.error(
      "bake-demos: dist/cli.js is missing — run `npm run build` at the repo root first",
    );
    return 1;
  }
  if (args.includes("--check")) {
    const found = await problems();
    for (const p of found) console.error(`bake-demos: ${p}`);
    if (found.length === 0)
      console.log(
        `bake-demos: ${DEMO_SOURCES.length} demo reports match their sources`,
      );
    return found.length === 0 ? 0 : 1;
  }
  const unknown = args.filter((a) => !DEMO_SOURCES.some((s) => s.slug === a));
  if (unknown.length > 0) {
    console.error(
      `bake-demos: unknown slug ${unknown.join(", ")} — one of ${DEMO_SOURCES.map((s) => s.slug).join(", ")}`,
    );
    return 1;
  }
  const chosen =
    args.length === 0
      ? DEMO_SOURCES
      : DEMO_SOURCES.filter((s) => args.includes(s.slug));
  const lock = readLock();
  for (const src of chosen) {
    const { report, screen } = await bake(src);
    writeFileSync(join(REPORTS, src.file), report);
    writeFileSync(join(REPORTS, screenFile(src)), screen);
    lock[src.file] = {
      ...inputsOf(src),
      sha256: sha256(report),
      screenSha256: sha256(screen),
    };
    console.log(`bake-demos: ${src.file} ← ${describe(inputsOf(src))}`);
  }
  await writeLock(lock);
  await bakeStars(chosen);
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
