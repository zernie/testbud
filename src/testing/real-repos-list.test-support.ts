/**
 * The real repositories testbud is held against (testbud#1126): the one list,
 * `test/real-repos/repos.json`, read once into types. Everything that needs a
 * real repository reads this: the two runs of the answers, the site's demos
 * (`site/scripts/bake-demos.ts`) and `bench/leaderboard/run.mjs`.
 *
 * It imports no test runner, because the last two are plain scripts.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import * as Schema from "effect/Schema";
import { flatMap, isDeepEqual, map, sortBy } from "remeda";

/** This checkout. */
export const TESTBUD = resolve(import.meta.dirname, "..", "..");
export const REAL_REPOS = join(TESTBUD, "test", "real-repos");
export const DOGFOOD = join(TESTBUD, "test", "dogfood");
const LIST_FILE = join(REAL_REPOS, "repos.json");

const RepoName = Schema.String.check(Schema.isPattern(/^[\w.-]+\/[\w.-]+$/));
const Commit = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/));
/** Inside the repository, `/` on every machine, and no way out of it. */
const Folder = Schema.String.check(
  Schema.isPattern(/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$)).+$/),
);

/** A copy of a few of the repository's files, in `test/dogfood/<slice>`. */
const StoredShape = Schema.Struct({
  slice: Schema.String,
  /** The commit it was cut from, when that is not the repository's. */
  commit: Schema.optionalKey(Commit),
  /** The folders of `slice` that are plugins, each audited alone. */
  plugins: Schema.optionalKey(Schema.Array(Folder)),
  /**
   * The slice holds a plugin's folders and nothing that says it is one, so the
   * audit is told what a user would write: `"roots": ["."]` for this agent.
   */
  readRoot: Schema.optionalKey(Schema.String),
});
export type Stored = typeof StoredShape.Type;

const RealRepoShape = Schema.Struct({
  repo: RepoName,
  commit: Commit,
  /** Its SPDX name, or what the repository says instead. */
  licence: Schema.String,
  /** A collection's plugins, each audited alone beside the whole. */
  plugins: Schema.optionalKey(Schema.Array(Folder)),
  stored: Schema.optionalKey(Schema.Array(StoredShape)),
  /** Ranked by `bench/leaderboard/run.mjs`. */
  leaderboard: Schema.optionalKey(Schema.Literal(true)),
});
export type RealRepo = typeof RealRepoShape.Type;

/** One folder an audit is given: a repository, a stored slice of it, or a plugin in either. */
export const PlaceShape = Schema.Struct({
  repo: RepoName,
  slice: Schema.optionalKey(Schema.String),
  plugin: Schema.optionalKey(Folder),
});
export type Place = typeof PlaceShape.Type;

const Count = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(1),
);

/** What one agent's audit read: only what is there, so a kind left out is none. */
const InventoryShape = Schema.Struct({
  instructions: Schema.optionalKey(Count),
  skills: Schema.optionalKey(Count),
  agents: Schema.optionalKey(Count),
  commands: Schema.optionalKey(Count),
  hooks: Schema.optionalKey(Count),
  /** The audit reports whether there are servers, not how many. */
  mcp: Schema.optionalKey(Schema.Literal(true)),
});
export type Inventory = typeof InventoryShape.Type;

export const NOTHING = "nothing to audit";
/** A marketplace whose plugins are all in other repositories. */
export const PLUGINS_ELSEWHERE = "only plugins kept elsewhere";

const WhatWasReadShape = Schema.Union([
  Schema.Literals([NOTHING, PLUGINS_ELSEWHERE]),
  InventoryShape,
]);
export type WhatWasRead = typeof WhatWasReadShape.Type;

const ReadShape = Schema.Struct({
  ...PlaceShape.fields,
  /** By agent. */
  read: Schema.Record(Schema.String, WhatWasReadShape),
});
export type Read = typeof ReadShape.Type;

const RealReposFileShape = Schema.Struct({
  repos: Schema.Array(RealRepoShape),
  /** What each audit read, so an audit that reads nothing is never a clean one. */
  read: Schema.Array(ReadShape),
});
export type RealReposFile = typeof RealReposFileShape.Type;

const parse = Schema.decodeUnknownSync(
  Schema.fromJsonString(RealReposFileShape),
);

export const readRealRepos = (file: string = LIST_FILE): RealReposFile =>
  parse(readFileSync(file, "utf-8"));

/** The entry of `name`; a name the list does not hold is a mistake to fix there. */
export function realRepo(
  { repos }: Pick<RealReposFile, "repos">,
  name: string,
): RealRepo {
  const found = repos.find((r) => r.repo === name);
  if (found === undefined)
    throw new Error(`${name} is not in test/real-repos/repos.json: add it`);
  return found;
}

const plugins = (
  at: Pick<Place, "repo" | "slice">,
  folders: readonly string[] = [],
): readonly Place[] => [at, ...map(folders, (plugin) => ({ ...at, plugin }))];

/** Every folder of the whole repository to audit. */
export const wholePlaces = ({ repo, plugins: folders }: RealRepo) =>
  plugins({ repo }, folders);

/** Every folder of the stored slices of `repo` to audit. */
export const storedPlaces = ({
  repo,
  stored = [],
}: RealRepo): readonly Place[] =>
  flatMap(stored, ({ slice, plugins: folders }) =>
    plugins({ repo, slice }, folders),
  );

/** Every folder of the list to audit, and nothing else has an answer. */
export const allPlaces = ({
  repos,
}: Pick<RealReposFile, "repos">): readonly Place[] =>
  flatMap(repos, (r) => [...wholePlaces(r), ...storedPlaces(r)]);

/** `place` in a few words: what a failure names it by. */
export const placeName = ({ repo, slice, plugin }: Place): string =>
  [repo, slice && `the slice ${slice}`, plugin].filter(Boolean).join(", ");

/** Two places are the same one when this is. */
export const placeKey = ({ repo, slice, plugin }: Place): string =>
  JSON.stringify([repo, slice, plugin]);

/** What is wrong with one pinned `read`, now that the audit read `now`. */
export function readProblems(
  { read: pinned }: Pick<RealReposFile, "read">,
  now: Read,
): readonly string[] {
  const was = pinned.find((r) => placeKey(r) === placeKey(now));
  if (was !== undefined && isDeepEqual(was.read, now.read)) return [];
  const before =
    was === undefined ? "nothing about it" : JSON.stringify(was.read);
  return [
    `the audit of ${placeName(now)} read ${JSON.stringify(now.read)}, and test/real-repos/repos.json says ${before}. When that is right, its line is:\n    ${JSON.stringify(now)},`,
  ];
}

/** Pins `now`; what no longer has a place in the list goes. */
export function withReads(
  { repos, read }: RealReposFile,
  now: readonly Read[],
): RealReposFile {
  const listed = new Set(allPlaces({ repos }).map(placeKey));
  const fresh = new Set(now.map(placeKey));
  const kept = read.filter(
    (r) => listed.has(placeKey(r)) && !fresh.has(placeKey(r)),
  );
  return { repos, read: sortBy([...kept, ...now], placeKey) };
}

/** The path of `place` under the folder that holds its files. */
export const folderOf = (root: string, { plugin }: Place): string =>
  plugin === undefined ? root : join(root, plugin);

const line = (entry: object): string => `    ${JSON.stringify(entry)}`;

/** One entry a line, so a change to one is a one-line diff. */
const listed = (entries: readonly object[]): string =>
  entries.length === 0 ? "[]" : `[\n${entries.map(line).join(",\n")}\n  ]`;

/** `fields` as this folder's files are written. */
export function written(
  fields: Readonly<Record<string, number | readonly object[]>>,
): string {
  const all = Object.entries(fields).map(([key, value]) => {
    const text = typeof value === "number" ? String(value) : listed(value);
    return `  "${key}": ${text}`;
  });
  return `{\n${all.join(",\n")}\n}\n`;
}

export const writeRealRepos = ({ repos, read }: RealReposFile): void => {
  writeFileSync(LIST_FILE, written({ repos, read }));
};
