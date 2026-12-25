/**
 * Does each PATH an instruction file, skill, subagent or command names in its
 * prose exist in the repository? The detector behind the dead-reference rule,
 * shared by `lint`, `audit` and the browser engine (one-detector-no-drift).
 *
 * Extraction is the parser's (`proseRefs`: link and image destinations, code
 * spans outside code, HTML and quotes; `./tree-drawing.ts`: the paths a fenced
 * tree drawing names); whether a token is a path at all is
 * `./reference-shape.ts`; this module gathers and reports, and
 * `./reference-lookup.ts` RESOLVES. The sources are handed in by the scan,
 * which got them from the harness adapter: nothing here names a harness, a
 * file name or a rule.
 *
 * 🔴 DEAD ONLY WHEN NO BASE RESOLVES IT. A path in prose has no declared base,
 * so the reader's every plausible one is tried: the file's own directory, the
 * repository root, the nearest package root (a manifest file beside it), the
 * source's own roots (a skill's directory), and finally a suffix match against
 * the paths of the tree (narrowed for an instruction file: see
 * `suffixFound`). The accepted cost: a path that resolves from a base the
 * author did not mean is reported clean.
 *
 * A path the usual bases miss gets one more try, from the folders its
 * paragraph and the heading above it name (`./named-folders.ts`: "in
 * `packages/ui`, edit `src/theme.ts`"); found there, it is clean.
 *
 * TODO(#675): a file in another repository or an installed package that the
 * prose names without one of the cue words of `./prose-cues.ts` (a
 * dependency's `lib/index.d.ts`, a sibling checkout named only by its name)
 * is looked up in this one.
 *
 * Existence comes from the {@link DirListing} port the import check uses, so a
 * case-only difference is told apart from a missing file the same way, on disk
 * and in the browser.
 */
import { sortBy, uniqueBy } from "remeda";

import type { DirListing } from "./instruction-imports.js";
import {
  ancestors,
  dirOf,
  ignoreSetOf,
  isGitignored,
  type KeptOutTree,
} from "./kept-out.js";
import { foldersNear } from "./named-folders.js";
import { proseRefs } from "./prose-refs.js";
import {
  lookup,
  presentFrom,
  type DeadResolution,
  type LookupContext,
  type ReadTree,
} from "./reference-lookup.js";
import { treePaths } from "./reference-walk.js";
import {
  referenceCandidate,
  type ReferenceCandidate,
  type ReferenceVia,
} from "./reference-shape.js";
import { fenceBlocks, treeCandidates } from "./tree-drawing.js";

/** One file whose prose is checked. */
export interface ReferenceSource {
  /** Repo-relative path of the file. */
  readonly path: string;
  /** Which entry of `path` this is, when one file holds several. */
  readonly id?: string;
  readonly text: string;
  /** Set when `text` is not lines of the file as they stand: findings name no line. */
  readonly linesUnknown?: boolean;
  /** Further directories its paths may be relative to (a skill's own directory). */
  readonly roots?: readonly string[];
  /**
   * Tokens another rule already reports for this file (a skill's bundled
   * resources): one reference, at most one finding across rules.
   */
  readonly owned?: ReadonlySet<string>;
  /**
   * Whose tree its paths describe. `repository`: an instruction file of this
   * repository (the root's, a folder's), read only here, so a code span whose
   * FIRST segment exists is checked even when the rest of its directory does
   * not. `shipped`, the default: a skill, subagent or command, which a plugin
   * carries into other repositories, so a code span is checked only when its
   * whole directory exists here.
   */
  readonly reach?: "repository" | "shipped";
}

export type { DeadResolution } from "./reference-lookup.js";

/** A reference no base resolves. */
export interface DeadReference {
  /** Repo-relative path of the file that makes it. */
  readonly from: string;
  /** 1-based line of the reference in that file; absent when it is not known. */
  readonly line?: number;
  /** The reference as written. */
  readonly token: string;
  readonly via: ReferenceVia;
  readonly resolution: DeadResolution;
}

/** What the detector reads the repository through. */
export interface ReferenceTree extends KeptOutTree {
  readonly list: DirListing;
}

/** Files whose presence marks a package root. */
const PACKAGE_MANIFESTS: ReadonlySet<string> = new Set([
  "package.json",
  "Cargo.toml",
  "pyproject.toml",
  "go.mod",
]);

/**
 * `f` computed once per key. A cache local to one detector call — the disk
 * listing reads a directory per call, and every base of every reference asks
 * the same few — so the mutation never leaves this closure.
 */
function memoized<T extends object>(f: (key: string) => T): (key: string) => T {
  const seen = new Map<string, T>();
  return (key) => {
    const hit = seen.get(key);
    if (hit !== undefined) return hit;
    const value = f(key);
    // eslint-disable-next-line functional/immutable-data -- the cache above, private to this closure.
    seen.set(key, value);
    return value;
  };
}

/** The nearest directory above `path` that holds a package manifest, if any. */
function packageRoot(path: string, list: DirListing): string | undefined {
  return ancestors(path).find((dir) =>
    list(dir).some((e) => e.kind === "file" && PACKAGE_MANIFESTS.has(e.name)),
  );
}

/** Every base a path in `source` may be relative to, nearest first. */
function basesOf(source: ReferenceSource, list: DirListing): readonly string[] {
  const bases = [
    dirOf(source.path),
    "",
    packageRoot(source.path, list) ?? "",
    ...(source.roots ?? []),
  ];
  return [...new Set(bases)];
}

/** A candidate with the 1-based line it is written on. */
type Placed = ReferenceCandidate & { readonly line: number };

/** The candidates one source's prose makes. */
function proseCandidates(source: ReferenceSource): readonly Placed[] {
  const lines = source.text.split("\n");
  return proseRefs(source.text).flatMap((ref) => {
    const via = ref.kind === "link" ? "link" : "code";
    const line = lines.slice(ref.line - 1, ref.line).join("");
    const c = referenceCandidate(ref.value, via, { line, prose: ref.prose });
    return c === null ? [] : [{ ...c, line: ref.line }];
  });
}

/** The candidates of one source, prose and tree drawings, in line order, minus what another rule owns. */
function candidatesOf(source: ReferenceSource): readonly Placed[] {
  const drawn = fenceBlocks(source.text).flatMap(treeCandidates);
  return sortBy([...proseCandidates(source), ...drawn], (c) => c.line).filter(
    (c) => source.owned?.has(c.token) !== true,
  );
}

/** The dead references of one source, each path once per line. */
function deadIn(
  source: ReferenceSource,
  tree: ReadTree,
  walks: Pick<LookupContext, "allPaths" | "everyPath">,
): readonly DeadReference[] {
  const ctx: LookupContext = {
    bases: basesOf(source, tree.list),
    reach: source.reach ?? "shipped",
    tree,
    ...walks,
  };
  const nearby = foundNearby(source, ctx);
  const dead = candidatesOf(source).flatMap((c) => {
    const found = lookup(c, ctx);
    return found.kind === "dead" && !nearby(c)
      ? [{ path: c.path, ref: deadOf(source, c, found.resolution) }]
      : [];
  });
  // One finding per PATH per LINE: `[a](./docs/gone.md)` and `docs/gone.md`
  // on one line name one file, fixed once; the same path on two lines is two
  // places to fix.
  return uniqueBy(dead, (d) => `${String(d.ref.line)}:${d.path}`).map(
    (d) => d.ref,
  );
}

/**
 * Whether a candidate no usual base resolves is there from a folder its
 * paragraph or the heading above names ("Rule docs live in
 * `docs/rules/<plugin>/`; copy `lintkit/no-eq.mdx`"). Read only for a code
 * span, a link or a bare name: a tree drawing and a root-anchored path say
 * their own base. The source is parsed for it once, on first need.
 */
function foundNearby(
  source: ReferenceSource,
  ctx: LookupContext,
): (c: Placed) => boolean {
  const at = { bases: ctx.bases, list: ctx.tree.list };
  const near = memoized(() => ({
    folders: foldersNear(source.text, "paragraph", at),
  }));
  return (c) =>
    c.via !== "tree" &&
    c.via !== "root-anchored" &&
    presentFrom(c, near(source.path).folders(c.line), ctx.tree.list);
}

/** The finding one dead candidate makes. */
const deadOf = (
  source: ReferenceSource,
  c: Placed,
  resolution: DeadResolution,
): DeadReference => ({
  from: source.path,
  ...(source.linesUnknown === true ? {} : { line: c.line }),
  token: c.token,
  via: c.via,
  resolution,
});

/**
 * The tree as a fresh checkout holds it. A link that leaves the repository, or
 * resolves nowhere, is listed (git stores the link) as neither a file nor a
 * directory, and nothing is listed through it: a path through it is
 * unresolved, as in the walk, and the link is not mistaken for an empty
 * submodule. A directory is listed only when its parent lists it.
 */
function checkoutListing(raw: DirListing): DirListing {
  const list: DirListing = memoized((dir) =>
    dir === "" || entered(dir)
      ? raw(dir).map((e) =>
          e.link === "outside" ? { ...e, kind: "other" as const } : e,
        )
      : [],
  );
  function entered(dir: string): boolean {
    const cut = dir.lastIndexOf("/");
    const name = dir.slice(cut + 1);
    return list(cut < 0 ? "" : dir.slice(0, cut)).some(
      (e) => e.name === name && e.kind === "dir",
    );
  }
  return list;
}

/**
 * Every reference in the sources' prose that no base resolves, in source order.
 * A source a `.testbudrc.json#exclude` drops (`excluded` answers for its
 * repo-relative path) is not read. The tree is walked once, and only when some
 * reference fails every direct base.
 */
export function deadReferences(
  sources: readonly ReferenceSource[],
  tree: ReferenceTree,
  excluded: (path: string) => boolean,
): readonly DeadReference[] {
  const list = checkoutListing(tree.list);
  const ignores = memoized((dir) => ignoreSetOf(tree.gitignore(dir)));
  // The walk skips what the reader cannot follow either: an excluded path, a
  // gitignored one.
  const skip = (p: string, isDir: boolean): boolean =>
    excluded(p) || isGitignored(p, ignores, isDir);
  const walk = memoized(() => treePaths({ list, skip }));
  const allPaths = (): readonly string[] => walk("");
  // The same walk with what the user excluded kept in: an excluded file
  // still exists, which a bare name's near-miss reading needs to know.
  const wide = memoized(() =>
    treePaths({ list, skip: (p, isDir) => isGitignored(p, ignores, isDir) }),
  );
  const everyPath = (): readonly string[] => wide("");
  return uniqueBy(
    sources.filter((s) => !excluded(s.path)),
    (s) => JSON.stringify([s.path, s.id]),
  ).flatMap((s) => deadIn(s, { list, ignores }, { allPaths, everyPath }));
}
