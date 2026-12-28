/**
 * The DISCOVER step for skills, agents and commands: which entries of one kind
 * a harness has, and which of them it loads. The files a caller's folders list
 * are the default answer, and the adapter says what becomes of it.
 */
import { isDefined, partition, pickBy, sortBy } from "remeda";

import type { FileView } from "./core/file-view.js";
import { foldersOf, rootedFolders } from "./core/layout-lists.js";
import type { PluginLayout, SurfaceKind } from "./core/layout.js";
import type { LoadAnswer, SessionLoad } from "./core/load.js";
import type { MarkdownDialect } from "./core/markdown-surfaces.js";
import type { ListedFile } from "./core/read-surface.js";
import { normalizeSurfaceRoots } from "./core/surface-scopes.js";
import type {
  DiscoverInput,
  FoundSurface,
  SurfaceEntry,
  SurfaceRepo,
} from "./core/surface-source.js";
import type { ExcludeSet } from "./exclude.js";
import { answerOf, NOTHING } from "./load-answer.js";
import { pluginBy } from "./plugin-by.js";

/** Where and how one harness's surfaces are read. */
export interface ReadAt {
  readonly view: FileView;
  readonly layout: PluginLayout;
  readonly roots: readonly string[];
  readonly dialect: MarkdownDialect;
  readonly excludes?: ExcludeSet;
  /** Only what a session in the repository has; absent: what either session has. */
  readonly session?: "project";
}

/** {@link ReadAt}, with the repository as an adapter sees it. */
export interface SearchedAt extends ReadAt {
  readonly repo: SurfaceRepo;
}

type LeftOut = Extract<FoundSurface, { kind: "not-loaded" }>;

/** An entry as a key of its own. */
export const idOf = ({ path, id }: SurfaceEntry): string =>
  JSON.stringify([path, id]);

export const left = (entry: SurfaceEntry, why: string): LeftOut => ({
  kind: "not-loaded",
  entry,
  why,
});

/** What an adapter's code threw, for a message. */
export const said = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/** Where a session holds each kind. */
const FIELD_OF = {
  skill: "skills",
  agent: "agents",
  command: "commands",
} as const satisfies Record<SurfaceKind, keyof SessionLoad>;

/** Which session has a file at `path`, by the folder it is in. */
function sessionsWith(
  kind: SurfaceKind,
  path: string,
  { layout, roots }: Pick<SearchedAt, "layout" | "roots">,
): { readonly project: boolean; readonly plugin: boolean } {
  const isIn = (folders: ReturnType<typeof foldersOf>): boolean =>
    folders.some(({ dir }) => path.startsWith(`${dir}/`));
  const isProjects =
    isIn(foldersOf(layout, kind, "project")) ||
    normalizeSurfaceRoots(roots).some((root) =>
      isIn(rootedFolders(layout, kind, root)),
    );
  // In no folder at all: a manifest lists it, where the harness has such a key.
  const isListed = !isProjects && layout.manifestSurfaces?.[kind] !== undefined;
  const isPlugins = isIn(foldersOf(layout, kind, "plugin")) || isListed;
  return { project: isProjects || !isPlugins, plugin: isPlugins };
}

/**
 * The default answer for `kind`: `entries` by the folder each is in. A root the
 * owner named is the project's.
 */
function bySession(
  kind: SurfaceKind,
  entries: readonly SurfaceEntry[],
  at: SearchedAt,
): Pick<LoadAnswer, "project" | "plugin"> {
  const of = (session: "project" | "plugin"): SessionLoad => ({
    ...NOTHING,
    [FIELD_OF[kind]]: entries.filter(
      ({ path }) => sessionsWith(kind, path, at)[session],
    ),
  });
  const plugin = of("plugin");
  return {
    project: of("project"),
    ...(plugin[FIELD_OF[kind]].length > 0 ? { plugin } : {}),
  };
}

/** What an adapter's own finder of one kind is asked with. */
const askedOf = (
  at: SearchedAt,
  listed: readonly FoundSurface[],
): DiscoverInput => ({
  repo: at.repo,
  layout: at.layout,
  roots: at.roots,
  listed,
  ...pickBy({ pluginBy: pluginBy(at.view, at.layout) }, isDefined),
});

/**
 * The default answer for one kind: the listed files, or what the adapter's own
 * finder of that kind makes of them. The listed files alone when it throws.
 */
function listedBy(
  kind: SurfaceKind,
  files: readonly ListedFile[],
  at: SearchedAt,
): { readonly found: readonly FoundSurface[]; readonly failures: string[] } {
  const { layout } = at;
  const listed = files.map(
    ({ entry }): FoundSurface => ({ kind: "loaded", entry }),
  );
  const discover = layout.experimental_sources?.[kind]?.discover;
  if (discover === undefined) return { found: listed, failures: [] };
  try {
    return { found: [...discover(askedOf(at, listed))], failures: [] };
  } catch (e) {
    const failure = `the ${layout.name} adapter failed to find its own ${kind}s (${said(e)}); only the ones in its listed folders were read.`;
    return { found: listed, failures: [failure] };
  }
}

/**
 * What the sessions asked about hold of `kind`: an entry of both once, one a
 * session repeats as often.
 */
function heldOf(
  kind: SurfaceKind,
  { project, plugin = NOTHING }: LoadAnswer,
  { session }: Pick<ReadAt, "session">,
): readonly SurfaceEntry[] {
  const own = project[FIELD_OF[kind]];
  if (session === "project") return own;
  const ids = new Set(own.map(idOf));
  return [...own, ...plugin[FIELD_OF[kind]].filter((e) => !ids.has(idOf(e)))];
}

/** `listed`, as an adapter is asked about it. */
function asAnswer(
  kind: SurfaceKind,
  listed: readonly FoundSurface[],
  at: SearchedAt,
): LoadAnswer {
  const [loaded, leftOut] = partition(listed, (f) => f.kind === "loaded");
  const entries = loaded.map((f) => f.entry);
  return {
    ...bySession(kind, entries, at),
    notLoaded: leftOut.map(({ entry, why }) => ({ surface: kind, entry, why })),
  };
}

/** What each session has of one kind, by the adapter's word. */
export const answerFor = (
  kind: SurfaceKind,
  files: readonly ListedFile[],
  at: SearchedAt,
): LoadAnswer =>
  answerOf(at, [kind], asAnswer(kind, listedBy(kind, files, at).found, at));

/** What the adapter says of every entry of one kind, in the order it was listed. */
export function foundBy(
  kind: SurfaceKind,
  files: readonly ListedFile[],
  at: SearchedAt,
): { readonly found: readonly FoundSurface[]; readonly failures: string[] } {
  const { found: listed, failures } = listedBy(kind, files, at);
  const answer = answerOf(at, [kind], asAnswer(kind, listed, at));
  const placeIn = new Map(listed.map((f, i) => [idOf(f.entry), i]));
  const loaded = sortBy(
    heldOf(kind, answer, at),
    (e) => placeIn.get(idOf(e)) ?? listed.length,
  ).map((entry): FoundSurface => ({ kind: "loaded", entry }));
  const leftOut = answer.notLoaded
    .filter(({ surface }) => surface === kind)
    .map(({ entry, why }) => left(entry, why));
  return { found: [...loaded, ...leftOut], failures };
}
