/**
 * The DISCOVER and PARSE steps for skills, agents and commands: from the files
 * a caller's folders list to the records every check reads.
 *
 * One path for every adapter. A layout's own source is asked with the default
 * answer in hand, and a layout without one gives that same answer, so the two
 * cannot read a repository differently. What a caller LISTS is its own: a scan
 * lists what the harness loads, coverage every path a test may sit beside, the
 * session listing the project's folders alone.
 */
import { groupBy, mapValues, partition, unique } from "remeda";

import type { FileView } from "./core/file-view.js";
import { sessionSkillFiles } from "./core/always-loaded.js";
import { SESSION_SKILL_FILE, type PluginLayout } from "./core/layout.js";
import {
  listedSkill,
  MARKDOWN,
  type MarkdownDialect,
} from "./core/markdown-surfaces.js";
import type { ListedSkill } from "./core/skill-listing.js";
import type {
  ListedFile,
  NotLoadedSurface,
  ReadSurface,
  ReadSurfaces,
} from "./core/read-surface.js";
import type {
  FoundSurface,
  SurfaceEntry,
  SurfaceRecords,
  SurfaceRepo,
  SurfaceSources,
} from "./core/surface-source.js";
import type { ExcludeSet } from "./exclude.js";
import type { LoadedPlugin } from "./plugin-loader.js";
import { basename, dirname, join } from "./posix-path.js";
import { reportedSurfacePath, type SurfaceClassifier } from "./scan-core.js";
import { repoOf } from "./surface-repo.js";

type Kind = keyof SurfaceRecords;
type LeftOut = Extract<FoundSurface, { kind: "not-loaded" }>;

/** Where and how one harness's surfaces are read. */
export interface ReadAt {
  readonly view: FileView;
  readonly layout: PluginLayout;
  readonly roots: readonly string[];
  readonly dialect: MarkdownDialect;
  readonly excludes?: ExcludeSet;
}

/** One kind, read: {@link ReadSurfaces} with only that kind in it. */
export interface KindRead<K extends Kind> {
  readonly read: readonly ReadSurface<K>[];
  readonly notLoaded: readonly NotLoadedSurface[];
  readonly failures: readonly string[];
}

const idOf = ({ path, id }: SurfaceEntry): string => JSON.stringify([path, id]);

const left = (entry: SurfaceEntry, why: string): LeftOut => ({
  kind: "not-loaded",
  entry,
  why,
});

const said = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/** What the adapter's source finds; the listed entries alone when it throws. */
function foundBy(
  kind: Kind,
  files: readonly ListedFile[],
  at: ReadAt & { readonly repo: SurfaceRepo },
): { readonly found: readonly FoundSurface[]; readonly failures: string[] } {
  const { repo, layout, roots } = at;
  const listed = files.map(
    ({ entry }): FoundSurface => ({ kind: "loaded", entry }),
  );
  const discover = layout.experimental_sources?.[kind]?.discover;
  if (discover === undefined) return { found: listed, failures: [] };
  try {
    const found = [...discover({ repo, layout, roots, listed })];
    return { found, failures: [] };
  } catch (e) {
    const failure = `the ${layout.name} adapter failed to find its own ${kind}s (${said(e)}); only the ones in its listed folders were read.`;
    return { found: listed, failures: [failure] };
  }
}

/** Each entry once: a repeat says so instead of counting twice. */
const eachOnce = (found: readonly FoundSurface[]): readonly FoundSurface[] => {
  const first = new Map(
    found.map((f, at) => [idOf(f.entry), at] as const).reverse(),
  );
  return found.map((f, at) =>
    first.get(idOf(f.entry)) === at
      ? f
      : left(f.entry, "same path and id as another entry"),
  );
};

const skillFolder = (key: string): string =>
  dirname(key) === "." ? key : basename(dirname(key));

/** What an entry no folder lists is called: a SKILL.md of its own as in a listed folder. */
const calledIn = (
  { path, id }: SurfaceEntry,
  name: string | undefined,
): string =>
  id === undefined && basename(path) === SESSION_SKILL_FILE
    ? skillFolder(path)
    : (name ?? id ?? basename(path));

/** How the entries of one kind are read. */
interface Reading<K extends Kind> {
  readonly surface: K;
  readonly repo: SurfaceRepo;
  readonly root: string;
  readonly listed: ReadonlyMap<string, ListedFile>;
  readonly parse: (entry: SurfaceEntry, text: string) => SurfaceRecords[K];
}

/** One entry read and parsed; throws what its adapter throws. */
function parsed<K extends Kind>(
  entry: SurfaceEntry,
  { surface, repo, root, listed, parse }: Reading<K>,
): ReadSurface<K> | LeftOut {
  const file = listed.get(idOf(entry));
  if (file !== undefined)
    return { ...file, surface, record: parse(entry, file.text) };
  const text = repo.read(entry.path);
  if (text === null) return left(entry, "the file cannot be read");
  const record = parse(entry, text);
  return {
    surface,
    key: entry.path,
    onDisk: join(root, entry.path),
    entry,
    loadedAs: calledIn(entry, record.name),
    text: entry.id === undefined ? text : record.body,
    record,
  };
}

function readOne<K extends Kind>(
  found: FoundSurface,
  reading: Reading<K>,
): ReadSurface<K> | LeftOut {
  if (found.kind === "not-loaded") return found;
  try {
    return parsed(found.entry, reading);
  } catch (e) {
    return left(found.entry, `the adapter failed to read it (${said(e)})`);
  }
}

/** How a layout reads one entry: its source's parse, or markdown. */
function parserOf<K extends Kind>(
  kind: K,
  { layout, dialect, repo }: ReadAt & { readonly repo: SurfaceRepo },
): Reading<K>["parse"] {
  const sources: SurfaceSources = layout.experimental_sources ?? {};
  const own: NonNullable<SurfaceSources[K]>["parse"] = sources[kind]?.parse;
  return (entry, text) => {
    const asMarkdown = () => MARKDOWN[kind](text, dialect);
    return own === undefined
      ? asMarkdown()
      : own({ entry, text, repo, asMarkdown });
  };
}

/** Every entry of one kind: the `listed` files, as the adapter's source has them. */
export function readKind<K extends Kind>(
  kind: K,
  listed: readonly ListedFile[],
  at: ReadAt,
): KindRead<K> {
  const repo = repoOf(at);
  const { found, failures } = foundBy(kind, listed, { ...at, repo });
  const reading: Reading<K> = {
    surface: kind,
    repo,
    root: at.view.root,
    listed: new Map(listed.map((l) => [idOf(l.entry), l])),
    parse: parserOf(kind, { ...at, repo }),
  };
  const [leftOut, read] = partition(
    eachOnce(found).map((f) => readOne(f, reading)),
    (r): r is LeftOut => "kind" in r,
  );
  return {
    read,
    notLoaded: leftOut.map(({ entry, why }) => ({ surface: kind, entry, why })),
    failures,
  };
}

/** The files a scan loaded, by kind. */
export type ListedFiles = { readonly [K in Kind]: readonly ListedFile[] };

/** DISCOVER and PARSE of every kind for one harness. */
export function readSurfaces(listed: ListedFiles, at: ReadAt): ReadSurfaces {
  const skill = readKind("skill", listed.skill, at);
  const agent = readKind("agent", listed.agent, at);
  const command = readKind("command", listed.command, at);
  const all = [skill, agent, command];
  return {
    skill: skill.read,
    agent: agent.read,
    command: command.read,
    notLoaded: all.flatMap((k) => k.notLoaded),
    failures: unique(all.flatMap((k) => k.failures)),
  };
}

/** Which loaded files are of a kind, and what the harness calls one by its place. */
const IN_FOLDERS: {
  readonly [K in Kind]: {
    readonly is: (cls: SurfaceClassifier, key: string) => boolean;
    readonly named: (cls: SurfaceClassifier, key: string) => string;
  };
} = {
  skill: {
    is: (c, key) => c.isSkill(key),
    named: (_, key) => skillFolder(key),
  },
  agent: {
    is: (c, key) => c.isAgent(key),
    named: (c, key) => c.agentName(key) ?? basename(key, ".md"),
  },
  command: {
    is: (c, key) => c.isCommand(key),
    named: (_, key) => basename(key, ".md"),
  },
};

/**
 * The skills, agents and commands among the files the loader read. Entries a
 * manifest writes inline share its path, so those carry an id.
 */
export function loadedFiles(
  { files, sources }: Pick<LoadedPlugin, "files" | "sources">,
  cls: SurfaceClassifier,
  root: string,
): ListedFiles {
  return mapValues(IN_FOLDERS, ({ is, named }): readonly ListedFile[] => {
    const own = Object.entries(files)
      .filter(([key]) => is(cls, key))
      .map(([key, text]) => ({
        key,
        text,
        onDisk: sources[key],
        loadedAs: named(cls, key),
        path: reportedSurfacePath(key, sources[key], root),
      }));
    const sharing = groupBy(own, (f) => f.path);
    return own.map(({ path, ...f }) => ({
      ...f,
      entry: sharing[path]?.length === 1 ? { path } : { path, id: f.loadedAs },
    }));
  });
}

/**
 * Every skill a session at the root of `view` loads, as the harness lists it.
 * The repository's own excludes and extra roots stay out: they say what testbud
 * reads, not what the harness loads.
 */
export const sessionSkills = (
  files: Readonly<Record<string, string>>,
  at: Omit<ReadAt, "roots" | "excludes">,
): readonly ListedSkill[] =>
  readKind("skill", sessionSkillFiles(at.layout, files), {
    ...at,
    roots: [],
  }).read.map(listedSkill);
