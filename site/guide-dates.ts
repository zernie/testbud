import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GUIDES_DIR, GUIDES_SOURCE, type PageDir } from "./site-pages";

/** A calendar day, `YYYY-MM-DD`: the form `sitemap.xml` and JSON-LD both take. */
export type Day = string;

/** When each page last changed. A page with no known date is absent, never given the build's date. */
export type PageDates = ReadonlyMap<PageDir, Day>;

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

const git = (...args: string[]): string =>
  execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" }).trim();

/** The commits a shallow clone was cut at: git reports every older file as changed there. */
function shallowCuts(): ReadonlySet<string> {
  const file = resolve(repoRoot, git("rev-parse", "--git-path", "shallow"));
  return new Set(
    existsSync(file) ? readFileSync(file, "utf8").split("\n") : [],
  );
}

/**
 * The day of the last commit that changed a guide, or `undefined` for a guide not committed yet.
 * Throws when a shallow clone hides that commit: its cut-off date would be a wrong one.
 */
function lastChanged(path: string, cuts: ReadonlySet<string>): Day | undefined {
  const line = git("log", "-1", "--format=%H %cs", "--", path);
  if (line === "") return undefined;
  const [commit = "", day = ""] = line.split(" ");
  if (cuts.has(commit))
    throw new Error(
      `${path}: this shallow clone does not hold the commit that last changed it, so its date is unknown. Run \`git fetch --unshallow\` (in CI: \`fetch-depth: 0\`).`,
    );
  return day;
}

/** The last change of every guide page, and of the guide index: the day its newest guide changed. */
export function readGuideDates(): PageDates {
  const cuts = shallowCuts();
  const guides = readdirSync(resolve(repoRoot, GUIDES_SOURCE))
    .filter((file) => extname(file) === ".md")
    .flatMap((file) => {
      const day = lastChanged(`${GUIDES_SOURCE}${file}`, cuts);
      const dir = `${GUIDES_DIR}/${basename(file, ".md")}`;
      return day === undefined ? [] : [[dir, day] as const];
    });
  const newest = guides
    .map(([, day]) => day)
    .sort()
    .at(-1);
  return new Map(
    newest === undefined ? guides : [...guides, [GUIDES_DIR, newest]],
  );
}
