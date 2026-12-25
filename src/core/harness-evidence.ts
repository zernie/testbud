/**
 * Which harness a repository's OWN files point at — the evidence the CLI picks
 * a harness by when neither `--harness=` nor `.testbudrc.json#harnesses` says.
 *
 * 🔴 EVERY PATH HAS ONE NAMED OWNER, OR NONE. A layout declares what is its own
 * (`PluginLayout.owns`); everything else it reads decides nothing. `AGENTS.md`,
 * `.agents/` and `.mcp.json` are read by many tools and owned by none, so a
 * repository holding only those is `shared-only`, never a guess. Guessing is
 * how an `AGENTS.md`-only repository was graded as one harness and then written
 * into that harness's config for good (#1011, #1025).
 *
 * Ownership is declared, not derived from who else reads the path: derived, a
 * newly registered harness that also reads `CLAUDE.md` would turn every
 * repository that has one into "cannot tell". Declared, registering a harness
 * can only add its own evidence.
 *
 * OWN evidence is a FILE that exists: an empty dot-directory is not evidence.
 *
 * STRENGTH is the adapter's own `detect` score for that one path (a manifest
 * outranks settings, settings outrank any other own file), floored at 1 — the
 * ladder `detect` already defines, asked about one file at a time rather than
 * written out a second time here.
 *
 * Pure: the filesystem arrives as two injected questions.
 *
 * 🔴 NO `remeda` HERE, on purpose: `adapter-registry` imports this module and
 * the registry is on every compiled hook's path, where a collection library is
 * a per-call cost (`src/hook-runtime-graph.test.ts` pins it). The few list
 * operations below are plain arrays; `Array#sort` is stable, so ties keep the
 * layout's order exactly as `firstBy`/`sortBy` would.
 */
import type { AnyNonEmptyArray } from "ts-essentials";

import type { HarnessAdapter } from "./adapter.js";
import type { PluginLayout } from "./layout.js";
import { discoverSurfaces, layoutLocations } from "./surface-discovery.js";

/**
 * A list that holds at least one item.
 *
 * @public
 */
export type NonEmpty<T> = Readonly<AnyNonEmptyArray<T>>;

/** One harness's strongest own file. */
export interface OwnEvidence<A extends HarnessAdapter = HarnessAdapter> {
  readonly adapter: A;
  /** The adapter's `detect` score for {@link path} alone, at least 1. */
  readonly strength: number;
  /** The repo-relative file that is the evidence. */
  readonly path: string;
}

/**
 * What a repository's files say about its harness. A tagged union because the
 * three answers lead to three different actions: run, ask, or say so.
 */
export type HarnessEvidence<A extends HarnessAdapter = HarnessAdapter> =
  /** At least one harness has its own files; each once, in the given order. */
  | { readonly kind: "own"; readonly found: NonEmpty<OwnEvidence<A>> }
  /** Only shared files: each candidate reads one of `paths`. */
  | {
      readonly kind: "shared-only";
      readonly candidates: NonEmpty<A>;
      readonly paths: NonEmpty<string>;
    }
  /** Nothing any of the given harnesses reads. */
  | { readonly kind: "none" };

/** The filesystem, as the two questions evidence asks. */
export interface EvidenceReader {
  /** Does this repo-relative path exist? */
  readonly exists: (repoRelative: string) => boolean;
  /**
   * Every FILE under this repo-relative directory, repo-relative, in a stable
   * order. Absent means directories are not looked into, so only the exact
   * files a layout names count.
   */
  readonly listFiles?: (repoRelativeDir: string) => readonly string[];
}

const firstSegment = (path: string): string => path.split("/")[0] ?? path;

/** A root-level file, or a path under a dot-directory: something one harness names. */
const isNamespaced = (path: string): boolean =>
  !path.includes("/") || firstSegment(path).startsWith(".");

const under = (path: string, base: string): boolean =>
  path === base || path.startsWith(`${base}/`);

/** The exact files a layout names, in the order its `detect` ranks them. */
function namedFiles(adapter: HarnessAdapter): readonly string[] {
  const l = adapter.layout;
  const named = [
    ...l.manifests.map((f) => f.path),
    ...(l.settings?.repo ?? []).map((f) => f.path),
    ...(l.marketplaces ?? []),
    l.instructionFile,
    ...layoutLocations(l).files,
  ].filter((f) => f !== "");
  return [...new Set(named)].filter(isNamespaced);
}

/** The outermost dot-directories a layout reads (`.claude`, not `.claude/skills`). */
function namespacedDirs(adapter: HarnessAdapter): readonly string[] {
  const dotted = layoutLocations(adapter.layout).dirs.filter((d) =>
    firstSegment(d).startsWith("."),
  );
  return dotted.filter(
    (d) => !dotted.some((other) => other !== d && under(d, other)),
  );
}

/** `xs` as a non-empty list, or `undefined` when it holds nothing. */
export function nonEmpty<T>(xs: readonly T[]): NonEmpty<T> | undefined {
  if (xs.length === 0) return undefined;
  const [head, ...tail] = xs;
  return [head, ...tail];
}

/** `f` over each of `xs`; as many as there were, so never none. */
export function mapNonEmpty<T, U>(
  [head, ...tail]: NonEmpty<T>,
  f: (x: T) => U,
): NonEmpty<U> {
  return [f(head), ...tail.map(f)];
}

/** Is `path` one of the files or folders this layout declares as its own? */
export const ownsPath = (
  { owns }: Pick<PluginLayout, "owns">,
  path: string,
): boolean =>
  owns.files.includes(path) || owns.dirs.some((dir) => under(path, dir));

/** The adapter's `detect` score for `path` alone, floored at 1. */
const strengthOf = (adapter: HarnessAdapter, path: string): number =>
  Math.max(1, adapter.detect((p) => p === path).specificity);

/**
 * The own files of `adapter` that exist; its folders are looked into only when
 * no file it names is there (a settings file already settles it, and a
 * dot-directory can be large).
 */
function ownFiles(
  adapter: HarnessAdapter,
  io: EvidenceReader,
): readonly string[] {
  const { layout } = adapter;
  const named = [...namedFiles(adapter), ...layout.owns.files].filter(
    (f) => ownsPath(layout, f) && io.exists(f),
  );
  return named.length > 0
    ? [...new Set(named)]
    : layout.owns.dirs.flatMap((d) => io.listFiles?.(d) ?? []);
}

/** What `adapter` reads here that is not its own: files, and folders with a file in them. */
function sharedPathsOf(
  adapter: HarnessAdapter,
  io: EvidenceReader,
): readonly string[] {
  const files = namedFiles(adapter).filter((f) => io.exists(f));
  const dirs = namespacedDirs(adapter).filter(
    (d) => (io.listFiles?.(d) ?? []).length > 0,
  );
  return [...files, ...dirs].filter((p) => !ownsPath(adapter.layout, p));
}

/** The adapter's strongest own file, if it has one. */
function strongest<A extends HarnessAdapter>(
  adapter: A,
  io: EvidenceReader,
): readonly OwnEvidence<A>[] {
  const path = [...ownFiles(adapter, io)]
    .sort((a, b) => strengthOf(adapter, b) - strengthOf(adapter, a))
    .at(0);
  return path === undefined
    ? []
    : [{ adapter, strength: strengthOf(adapter, path), path }];
}

/** Only shared files exist: who reads them, or `none` when nothing exists. */
function sharedOnly<A extends HarnessAdapter>(
  adapters: readonly A[],
  io: EvidenceReader,
): HarnessEvidence<A> {
  const read = adapters.map((adapter) => ({
    adapter,
    paths: sharedPathsOf(adapter, io),
  }));
  const paths = nonEmpty(
    [...new Set(read.flatMap((r) => r.paths))].sort((a, b) =>
      a.localeCompare(b),
    ),
  );
  const candidates = nonEmpty(
    read.filter((r) => r.paths.length > 0).map((r) => r.adapter),
  );
  return paths === undefined || candidates === undefined
    ? { kind: "none" }
    : { kind: "shared-only", candidates, paths };
}

/**
 * The files here one of `adapters` loads from a folder no tool names as its own
 * (`skills/ship/SKILL.md`). They say nothing about WHICH harness it is, so they
 * are no evidence; they do say there is something to check once one is chosen.
 */
export function loadableFiles(
  adapters: readonly HarnessAdapter[],
  io: EvidenceReader,
): readonly string[] {
  const places = adapters.map((a) => layoutLocations(a.layout));
  const plain = (paths: readonly string[]): readonly string[] =>
    [...new Set(paths)].filter((p) => !isNamespaced(p));
  const files = plain(places.flatMap((p) => p.files)).filter(io.exists);
  const inDirs = places
    .flatMap((p) => p.dirs)
    .filter((d) => !firstSegment(d).startsWith("."));
  const surfaces = discoverSurfaces(
    [...new Set(inDirs)].flatMap((d) => io.listFiles?.(d) ?? []),
  );
  return [...files, ...surfaces.map((s) => s.path)];
}

/** Evidence for a repository, judged against `adapters`: the registered set. */
export function harnessEvidence<A extends HarnessAdapter>(
  adapters: readonly A[],
  io: EvidenceReader,
): HarnessEvidence<A> {
  const found = nonEmpty(adapters.flatMap((a) => strongest(a, io)));
  return found === undefined
    ? sharedOnly(adapters, io)
    : { kind: "own", found };
}
