/**
 * How old the programs are that the CI workflow `testbud init` writes installs.
 *
 * Each is one exact version (`src/core/download.ts`), so it ages. The nightly
 * runs this file, which exits 1 once a newer version came out more than
 * MAX_DAYS after the pinned one, and the nightly's own issue reports it.
 *
 * Usage: node scripts/check-download-age.ts
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import type { HarnessInstall } from "../src/core/harness-install.ts";
import { COREPACK, type Download } from "../src/core/download.ts";

const MAX_DAYS = 90;
const DAY = 24 * 60 * 60 * 1000;

/** npm's answer: the newest version, and when each version came out. */
export interface Published {
  readonly newest: string;
  readonly time: Readonly<Record<string, string>>;
}

/** What is wrong with the pinned version, or null. */
export function ageProblem(
  { name, version }: Download,
  { newest, time }: Published,
): string | null {
  const days = (Date.parse(time[newest]) - Date.parse(time[version])) / DAY;
  // Not `days > MAX_DAYS`: a version npm does not know gives NaN.
  if (days <= MAX_DAYS) return null;
  return Number.isNaN(days)
    ? `${name}@${version}: npm does not list this version, or not its newest, ${newest}`
    : `${name}@${version} is ${String(Math.floor(days))} days older than ${newest}. Raise it where it is declared`;
}

const published = (name: string): Published => {
  const view = (field: string): string =>
    execFileSync("npm", ["view", name, field, "--json"], {
      encoding: "utf-8",
      maxBuffer: 64 * 1024 * 1024,
    });
  return {
    newest: JSON.parse(view("version")) as string,
    time: JSON.parse(view("time")) as Published["time"],
  };
};

/** Each adapter's agent, from its folder: a new adapter needs no edit here. */
async function agents(): Promise<readonly Download[]> {
  const root = new URL("../src/adapters/", import.meta.url);
  const files = readdirSync(root)
    .map((dir) => new URL(`${dir}/install.ts`, root))
    .filter((file) => existsSync(file));
  const loaded = await Promise.all(
    files.map(
      (file) =>
        import(file.href) as Promise<Readonly<Record<string, HarnessInstall>>>,
    ),
  );
  return loaded.flatMap((module) => Object.values(module).map((i) => i.cli));
}

if (import.meta.main) {
  const downloads: readonly Download[] = [COREPACK, ...(await agents())];
  const problems = downloads.flatMap(
    (d) => ageProblem(d, published(d.name)) ?? [],
  );
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exitCode = 1;
  else
    console.log(
      `${String(downloads.length)} programs, none over ${String(MAX_DAYS)} days old`,
    );
}
