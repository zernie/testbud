/**
 * How one candidate path RESOLVES: the lookup half of the dead-reference
 * detector (`./instruction-references.ts` gathers the candidates and the
 * bases, and reports). Each candidate is read from the bases its gate allows
 * (`ReferenceGate` in `./reference-shape.ts`), then by a suffix match against
 * the tree, then, for a bare file name, as a near miss (`./near-name.ts`).
 * Pure over the {@link DirListing} port.
 */
import { entryResolution, type DirListing } from "./instruction-imports.js";
import {
  dirOf,
  hasTemplateSibling,
  isGitignored,
  type IgnoreSet,
} from "./kept-out.js";
import { nameMatch } from "./near-name.js";
import {
  isUnderOutputDir,
  type ReferenceCandidate,
} from "./reference-shape.js";

/** Why a reference is dead. A tagged union: each reason is its own fact. */
export type DeadResolution =
  /**
   * Nothing at that path from any base. `moved` is set when exactly one file
   * in the tree has the same name — a hint, not a claim.
   */
  | { readonly kind: "missing"; readonly moved?: string }
  /** It exists only under another letter case: opens on macOS, not on Linux or in CI. */
  | { readonly kind: "case-mismatch"; readonly actual: string }
  /**
   * A bare file name no file in the tree has, while `similar` has its stem
   * under another extension or a name one edit away: renamed, or a typo.
   */
  | { readonly kind: "near-miss"; readonly similar: string };

/**
 * The tree as one detector call reads it: listings memoized as a checkout
 * holds them (`checkoutListing` in `./instruction-references.ts`), and each `.gitignore` parsed once.
 */
export interface ReadTree {
  readonly list: DirListing;
  readonly ignores: (dir: string) => IgnoreSet;
}

/**
 * `rel` read from `dir`, with `.` and `..` segments applied and a trailing
 * `/` dropped — or `null` when it climbs out of the repository.
 */
function joined(dir: string, rel: string): string | null {
  const segments = [...dir.split("/"), ...rel.split("/")].filter(
    (s) => s !== "" && s !== ".",
  );
  const kept = segments.reduce<readonly string[] | null>((acc, s) => {
    if (acc === null) return null;
    if (s !== "..") return [...acc, s];
    return acc.length === 0 ? null : acc.slice(0, -1);
  }, []);
  return kept === null ? null : kept.join("/");
}

/**
 * Whether `path` runs through a directory testbud cannot see into: one that
 * holds its own `.git` (a submodule or a nested repository) or one that is
 * empty (a submodule not checked out).
 */
function throughNestedRepo(path: string, list: DirListing): boolean {
  const segments = path.split("/");
  return segments.slice(0, -1).some((_, i) => {
    const dir = segments.slice(0, i + 1).join("/");
    const parent = segments.slice(0, i).join("/");
    const isDir = list(parent).some(
      (e) => e.kind === "dir" && e.name === segments[i],
    );
    const inside = isDir ? list(dir) : [];
    return (
      isDir && (inside.length === 0 || inside.some((e) => e.name === ".git"))
    );
  });
}

/** What a lookup reads: the source's bases and reach, the tree, and every path in it (walked on first need). */
export interface LookupContext {
  readonly bases: readonly string[];
  readonly reach: "repository" | "shipped";
  readonly tree: ReadTree;
  readonly allPaths: () => readonly string[];
  /**
   * Every path of the tree, what `.testbudrc.json#exclude` names included
   * (walked on first need): a file the user keeps out of the checks still
   * exists, so a bare name it carries is no near miss.
   */
  readonly everyPath: () => readonly string[];
}

/** What one candidate resolves to from the bases: found, out of the tree's view, or dead. */
export type Lookup =
  | { readonly kind: "found" }
  | { readonly kind: "unseen" }
  | { readonly kind: "dead"; readonly resolution: DeadResolution };

/** The bases a candidate is read from: the root alone for a root-anchored one. */
const basesFor = (
  candidate: ReferenceCandidate,
  ctx: LookupContext,
): readonly string[] => (candidate.gate === "root" ? [""] : ctx.bases);

/** The candidate's path from each base that stays inside the repository. */
function joinedFromBases(
  candidate: ReferenceCandidate,
  bases: readonly string[],
): readonly string[] {
  return bases.flatMap((b) => {
    const p = joined(b, candidate.path);
    return p === null ? [] : [p];
  });
}

/**
 * Whether some base has the candidate exactly as written: the plain question,
 * with no gate, no suffix and no near miss, for a base the prose names (a
 * folder of the same paragraph, `./named-folders.ts`).
 */
export function presentFrom(
  candidate: ReferenceCandidate,
  bases: readonly string[],
  list: DirListing,
): boolean {
  return joinedFromBases(candidate, bases).some(
    (p) => entryResolution(p, list) === null,
  );
}

/** Whether `rel` is an entry, in any letter case, from some base. */
function existsFromSome(
  rel: string,
  bases: readonly string[],
  list: DirListing,
): boolean {
  if (rel === "") return true;
  return bases.some((b) => {
    const p = joined(b, rel);
    return p !== null && entryResolution(p, list)?.kind !== "missing";
  });
}

/** A path's first segment: `src` of `src/a/b.ts`. */
const firstSegment = (path: string): string => path.split("/")[0] ?? "";

/** A path's parent directory, a trailing slash aside. */
const parentOf = (path: string): string => dirOf(path.replace(/\/$/, ""));

/**
 * What must exist before a candidate is judged at all (its
 * {@link ReferenceCandidate.gate}). A missing file in a directory the
 * repository has is a broken pointer, while a span into a directory it lacks
 * (`repro/tools/x.py` "copied from another paper", `.claude/hooks/x.ts` of the
 * repository a skill is installed in) points into another repository's tree.
 * An instruction file of this repository describes only this one, so its
 * span needs only its first segment here.
 */
function mustExist(
  candidate: ReferenceCandidate,
  reach: LookupContext["reach"],
): string {
  switch (candidate.gate) {
    case "none":
    case "name":
      return "";
    case "directory":
      return parentOf(candidate.path);
    case "root":
      return firstSegment(candidate.path);
    case "source":
      return reach === "repository"
        ? firstSegment(candidate.path)
        : parentOf(candidate.path);
  }
}

/** Whether the candidate's gate holds it back: what it needs exists from no base. */
const gateFails = (
  candidate: ReferenceCandidate,
  ctx: LookupContext,
): boolean =>
  !existsFromSome(
    mustExist(candidate, ctx.reach),
    basesFor(candidate, ctx),
    ctx.tree.list,
  );

/** The path without leading `../`, for a match against the tree's suffixes. */
const suffixOf = (path: string): string =>
  path.replace(/^(?:\.\.\/)+/, "").replace(/\/$/, "");

/**
 * The lookups that need no walk of the tree: `found` when some base has the
 * path exactly, `unseen` when no base stays inside the repository, the
 * candidate's gate fails, or the path runs into what testbud cannot see.
 * `null` when only the tree walk can decide.
 */
function directLookup(
  candidate: ReferenceCandidate,
  paths: readonly string[],
  ctx: LookupContext,
): Lookup | null {
  if (paths.length === 0 || gateFails(candidate, ctx))
    return { kind: "unseen" };
  if (paths.some((p) => entryResolution(p, ctx.tree.list) === null))
    return { kind: "found" };
  return paths.some((p) => hiddenFromTree(p, ctx.tree))
    ? { kind: "unseen" }
    : null;
}

/** The paths of the tree that end with the candidate's at a segment boundary. */
function suffixHits(
  candidate: ReferenceCandidate,
  ctx: LookupContext,
): readonly string[] {
  const suffix = suffixOf(candidate.path);
  return ctx.allPaths().filter((p) => p === suffix || p.endsWith(`/${suffix}`));
}

/**
 * The directories an instruction file's path must resolve under: its first
 * segment from each base that has it. None when no base has it (`web/README.md`
 * is a partial path, matched anywhere).
 */
function anchorsOf(
  candidate: ReferenceCandidate,
  ctx: LookupContext,
): readonly string[] {
  const first = firstSegment(suffixOf(candidate.path));
  return joinedFromBases({ ...candidate, path: first }, ctx.bases).filter(
    (a) => entryResolution(a, ctx.tree.list) === null,
  );
}

/**
 * Whether a path of the tree ends with the candidate's at a segment boundary,
 * where the author could have meant it. For an instruction file of this
 * repository whose path's first segment exists from some base, only under
 * that directory, so a same-named folder of another package of a monorepo
 * does not count. A shipped skill names the tree of the repository it is
 * installed in, so any suffix counts for it, as before. A root-anchored path
 * is read from the root only, never by suffix.
 *
 * TODO(#675): rough. A first segment that exists from one base while the
 * author meant another (a root `components/` beside `src/components/`) now
 * reads the path as dead; a shipped skill's path is still found by any
 * same-suffix file (a vendored plugin's `hooks/hooks.json`).
 */
function suffixFound(
  candidate: ReferenceCandidate,
  ctx: LookupContext,
): boolean {
  if (candidate.gate === "root") return false;
  const hits = suffixHits(candidate, ctx);
  const anchors = ctx.reach === "shipped" ? [] : anchorsOf(candidate, ctx);
  return hits.some(
    (p) => anchors.length === 0 || anchors.some((a) => p.startsWith(`${a}/`)),
  );
}

/** A bare name, once no base has it: there under another directory, a near miss, or not judged. */
function nameLookup(candidate: ReferenceCandidate, ctx: LookupContext): Lookup {
  const match = nameMatch(candidate.path, {
    every: ctx.everyPath(),
    visible: ctx.allPaths(),
  });
  switch (match.kind) {
    case "present":
      return { kind: "found" };
    case "near":
      return {
        kind: "dead",
        resolution: { kind: "near-miss", similar: match.similar },
      };
    case "unrelated":
      return { kind: "unseen" };
  }
}

/**
 * Look a candidate up: {@link directLookup} first; a bare name then goes to
 * {@link nameLookup}; any other is `found` by {@link suffixFound}, else dead —
 * a case mismatch when one base has it under another letter case, else
 * missing.
 */
export function lookup(
  candidate: ReferenceCandidate,
  ctx: LookupContext,
): Lookup {
  const paths = joinedFromBases(candidate, basesFor(candidate, ctx));
  const direct = directLookup(candidate, paths, ctx);
  if (direct !== null) return direct;
  if (candidate.gate === "name") return nameLookup(candidate, ctx);
  if (suffixFound(candidate, ctx)) return { kind: "found" };
  const cased = paths.flatMap((p) => {
    const r = entryResolution(p, ctx.tree.list);
    return r?.kind === "case-mismatch" ? [r] : [];
  });
  return {
    kind: "dead",
    resolution: cased[0] ?? missing(candidate.path, ctx.allPaths()),
  };
}

/**
 * A path testbud cannot judge: under a gitignored entry, an output dir or a
 * submodule, or a local file made from a committed template beside it.
 */
function hiddenFromTree(path: string, tree: ReadTree): boolean {
  return (
    isUnderOutputDir(path) ||
    isGitignored(path, tree.ignores) ||
    throughNestedRepo(path, tree.list) ||
    hasTemplateSibling(path, tree.list)
  );
}

/** A `missing` resolution, with the one same-named file in the tree as a hint. */
function missing(path: string, all: readonly string[]): DeadResolution {
  const bare = suffixOf(path);
  const name = bare.slice(bare.lastIndexOf("/") + 1);
  const same = all.filter((p) => p === name || p.endsWith(`/${name}`));
  return same.length === 1
    ? { kind: "missing", moved: same[0] }
    : { kind: "missing" };
}
