/**
 * A repository several harnesses read, for the tests of the merged scan: files
 * and links on disk, and harnesses that do not exist, made from one that does.
 * A made-up harness keeps its own folders, so a test can add as many as it
 * needs without naming a real one.
 */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { map } from "remeda";

import { ADAPTERS } from "../adapter-registry.js";
import type { HarnessAdapter } from "../core/adapter.js";
import type { NonEmpty } from "../core/harness-evidence.js";
import { projectHome } from "../core/layout-lists.js";
import { makeTmpDir } from "../core/tmp-root.js";
import { diskView } from "../host/disk-view.io.js";
import {
  scanHarnesses,
  type HarnessToScan,
  type SharedScanOptions,
} from "../scan-harnesses.js";
import type { ScanReport } from "../scan.js";

/** Repo-relative path to text, and link path to the path it leads to. */
export interface RepoOnDisk {
  readonly files: Readonly<Record<string, string>>;
  readonly links?: Readonly<Record<string, string>>;
}

/** The repository, written to a fresh temp directory the caller removes. */
export function repoOnDisk({ files, links = {} }: RepoOnDisk): string {
  const dir = makeTmpDir("shared-repo");
  const at = (rel: string): string => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    return join(dir, rel);
  };
  for (const [rel, text] of Object.entries(files)) writeFileSync(at(rel), text);
  for (const [rel, target] of Object.entries(links))
    symlinkSync(relative(dirname(at(rel)), join(dir, target)), join(dir, rel));
  return dir;
}

/** An adapter as a harness to scan under. */
export const readBy = ({
  layout,
  dialect,
}: Pick<HarnessAdapter, "layout" | "dialect">): HarnessToScan => ({
  layout,
  dialect,
  roots: [],
});

/** Every registered harness. */
export const REGISTERED: NonEmpty<HarnessToScan> = map(ADAPTERS, readBy);

/** A harness that obeys `adapter`'s dialect and keeps its own folders. */
export const madeUp = (
  { layout, dialect }: Pick<HarnessAdapter, "layout" | "dialect">,
  name: string,
): HarnessToScan =>
  readBy({
    dialect,
    layout: {
      ...layout,
      name,
      instructionFile: `${name.toUpperCase()}.md`,
      surfaces: {
        skill: [{ dir: `.${name}/skills`, scope: "project" }],
        agent: [{ dir: `.${name}/agents`, scope: "project" }],
      },
    },
  });

/** A skill file; `extra` is more frontmatter lines, each ending in a newline. */
export const skillText = (name: string, extra = ""): string =>
  `---\nname: ${name}\ndescription: The ${name} skill of the repository several harnesses read\n${extra}---\n# ${name}\n`;

/** Where `h` finds the skill `name`: its folder, and the file in it. */
export function skillAt(
  h: Pick<HarnessToScan, "layout">,
  name: string,
): { readonly dir: string; readonly file: string } {
  const dir = `${projectHome(h.layout, "skill") ?? "skills"}/${name}`;
  return { dir, file: `${dir}/SKILL.md` };
}

/** The directory, scanned under each of `harnesses`. */
export const scanUnder = (
  dir: string,
  harnesses: NonEmpty<HarnessToScan>,
  opts?: SharedScanOptions,
): ScanReport => scanHarnesses(diskView(dir), harnesses, opts);

/** Every order of a list. */
export function ordersOf<T>(items: NonEmpty<T>): readonly NonEmpty<T>[] {
  const [first, ...rest] = items;
  const [second, ...others] = rest;
  if (second === undefined) return [[first]];
  return ordersOf<T>([second, ...others]).flatMap((order) =>
    [...order, first].map(
      (_, i): NonEmpty<T> =>
        i === 0
          ? [first, ...order]
          : [order[0], ...order.slice(1, i), first, ...order.slice(i)],
    ),
  );
}

/** A value with every object's keys in name order, so two reports compare. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === "object" && v !== null && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([a], [b]) => a.localeCompare(b)),
        )
      : v,
  );
}

/** What a report says, whatever order its lists are in. */
export const factsOf = (report: ScanReport): readonly string[] =>
  Object.entries({
    ...report,
    deadReferences: report.deadReferences(),
    documentedCommands: report.documentedCommands(),
  })
    .flatMap(([field, value]) =>
      Array.isArray(value)
        ? value.map((entry) => `${field} ${canonical(entry)}`)
        : [`${field} ${canonical(value)}`],
    )
    .sort((a, b) => a.localeCompare(b));

/** The harness names a list holds, by the last folder of each entry's path. */
export const heldBy = (
  list: readonly {
    readonly name: string;
    readonly harnesses: NonEmpty<string>;
  }[],
): readonly (readonly [string, NonEmpty<string>])[] =>
  list.map((e) => [e.name, e.harnesses]);
