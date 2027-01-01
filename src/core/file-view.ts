/**
 * The file-view port: one interface over "files", whatever holds them.
 *
 * Three views implement it: the disk (`src/host/disk-view.io.ts`), an
 * in-memory map of repo-relative paths to text (`./map-view.ts`, what the
 * browser engine holds), and a map layered over another view (`./layered-view.ts`,
 * the planned files of a compile seen on top of the disk). One list of cases
 * (`./file-view-cases.ts`) runs against all three, so the views cannot drift
 * apart without a test saying where.
 *
 * 🔴 THIS MODULE IS BROWSER-SAFE AND STAYS SO. No `node:*` import, no `glob`
 * import (not even a type one: a type-only import is still a boundaries report
 * in core, and glob's module graph loads `node:fs` through path-scurry, so glob
 * can never sit in the browser engine however its `fs` option is fed). That is
 * why `glob` is a METHOD of the port rather than a library the scan calls: the
 * disk view answers it with `globSync` verbatim, the map view with minimatch
 * over its keys, and the cases pin that the two agree.
 *
 * Paths are absolute and POSIX (`/`-separated) under {@link FileView.root}.
 * The helpers at the bottom ({@link relativeUnder}, {@link joinUnder}) are the
 * pure path arithmetic the map and layered views share, so neither needs
 * `node:path`.
 *
 * Harness-agnostic: no harness, file name or rule id is spelled here.
 */
import type {
  DirEntry,
  DirEntryKind,
  DirListing,
} from "./instruction-imports.js";

/**
 * The path a glob ignore is asked about. glob hands its `IgnoreLike` a
 * path-scurry `Path`; these are the methods of it an ignore reads
 * (`relative()`: from the glob's `cwd`; `fullpath()`: absolute).
 */
export interface IgnoreCandidate {
  relative(): string;
  fullpath(): string;
  /** What glob's own `Ignore` asks: a pattern ending in `/**` or `/` matches only a directory itself. */
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
  isUnknown(): boolean;
}

/**
 * Structurally what glob's `IgnoreLike` is, without importing glob: glob's own
 * `Ignore` instances and `ExcludeSet.globIgnore` both satisfy it, and a value
 * of this type is accepted where glob takes an `IgnoreLike`.
 *
 * Wider than a `relative()`-only sketch: `src/exclude.ts` reads `fullpath()`.
 * glob's optional `add(pattern)` is left out; nothing here calls it.
 */
export interface IgnoreTest {
  ignored?(path: IgnoreCandidate): boolean;
  childrenIgnored?(path: IgnoreCandidate): boolean;
}

/** What a symlink leads to, read through the link (stat, not lstat). */
export type LinkTarget =
  | { readonly kind: "file"; readonly size: number; readonly real: string }
  | { readonly kind: "dir"; readonly real: string }
  | { readonly kind: "other"; readonly real: string };

/** A symlink that leads nowhere: its target is missing, or it is a loop of links. */
export interface DeadLink {
  readonly kind: "dead-link";
  /** The link's text, as written. */
  readonly target: string;
}

/** One entry that is there, as lstat sees it. A map view never yields "symlink" or "other". */
export type ViewEntry =
  | { readonly kind: "file"; readonly size: number }
  | { readonly kind: "dir" }
  | {
      readonly kind: "symlink";
      /** The link's text, as written. */
      readonly target: string;
      readonly resolved: LinkTarget;
    }
  /** A socket, a FIFO, a device. */
  | { readonly kind: "other" };

/**
 * Whether something is at a path. `present` means it can be reached, as
 * `existsSync` means it: a {@link DeadLink} is its own answer. `unreadable` is its own fact rather than a
 * second spelling of `missing`: a path through a loop of links (`ELOOP`) is
 * not absent, and folding the two is how a "missing → empty" slips in.
 */
export type EntryOutcome =
  | { readonly kind: "present"; readonly entry: ViewEntry }
  | DeadLink
  | { readonly kind: "missing" }
  | { readonly kind: "unreadable"; readonly code: string };

/** One name directly inside a directory, and what it is. */
export interface DirEnt {
  readonly name: string;
  readonly entry: ViewEntry | DeadLink;
}

/**
 * Why a directory could not be listed: every {@link ListOutcome} but `entries`.
 */
export type ListFailure =
  | { readonly kind: "missing" }
  | { readonly kind: "not-a-dir" }
  | { readonly kind: "unreadable"; readonly code: string };

/** Order is the SOURCE's (disk: readdir order; map: key insertion order). Never sorted here. */
export type ListOutcome =
  | { readonly kind: "entries"; readonly entries: readonly DirEnt[] }
  | ListFailure;

/**
 * Why a file could not be read: every {@link ReadOutcome} but `text`.
 */
export type ReadFailure =
  | { readonly kind: "missing" }
  | { readonly kind: "not-a-file" }
  | { readonly kind: "unreadable"; readonly code: string };

export type ReadOutcome =
  | { readonly kind: "text"; readonly text: string }
  | ReadFailure;

/** The `globSync` options the scan passes, and no others. */
export interface GlobOptions {
  /** Absolute; results are relative to it. */
  readonly cwd: string;
  readonly ignore?: readonly string[] | IgnoreTest;
  readonly dot?: boolean;
  readonly nodir?: boolean;
  /** Unset means case-sensitive in the map view; the disk view passes it to glob as given. */
  readonly nocase?: boolean;
}

/** One interface over files: the disk, a map, or a map layered over either. */
export interface FileView {
  /** disk: resolve(dir); map: the root it was given. */
  readonly root: string;
  readonly entry: (path: string) => EntryOutcome;
  readonly list: (dir: string) => ListOutcome;
  readonly read: (path: string) => ReadOutcome;
  /** Canonical path through every link on the way; undefined when it does not resolve. */
  readonly realpath: (path: string) => string | undefined;
  /**
   * Paths matching any pattern, relative to `opts.cwd`, in the source's order —
   * on disk exactly what glob's `globSync` returns. Relative patterns only.
   */
  readonly glob: (
    patterns: string | readonly string[],
    opts: GlobOptions,
  ) => readonly string[];
}

/** How an entry or root turns a directory into a view. Injected; app never builds one. */
export type ViewOf = (dir: string) => FileView;

/**
 * The three reads the disk hook scan makes (`HookDisk` in `src/hook-inventory.ts`,
 * which this shape satisfies structurally; core cannot import the app type).
 */
export interface HookReads {
  readonly exists: (absPath: string) => boolean;
  readonly read: (absPath: string) => string;
  readonly list: (absPath: string) => readonly string[];
}

/** What a listing calls an entry: a symlink is what it points at, `other` when that is nothing. */
function listedKind(entry: DirEnt["entry"]): DirEntryKind {
  switch (entry.kind) {
    case "file":
    case "dir":
    case "other":
      return entry.kind;
    case "symlink":
      return entry.resolved.kind;
    case "dead-link":
      return "other";
  }
}

/** Whether `real` is `realRoot` itself or below it. */
function inside(realRoot: string, real: string): boolean {
  return relativeUnder(realRoot, real) !== undefined;
}

/**
 * A {@link DirListing} over a view: the listing `src/core/instruction-imports.ts`
 * asks, keyed by a repo-relative directory (`""` is the root). Same answers as
 * the disk scan's own listing: each entry's kind with a symlink counted as what
 * it points at, `link` set on a symlink (`inside` when it resolves inside the
 * root's realpath, `outside` when it leaves it or resolves nowhere), and an
 * empty list for a directory that cannot be listed.
 */
export function listingOf(view: FileView): DirListing {
  const realRoot = view.realpath(view.root) ?? view.root;
  const dirEntry = (d: DirEnt): DirEntry => {
    const kind = listedKind(d.entry);
    if (d.entry.kind === "dead-link")
      return { name: d.name, kind, link: "outside" };
    if (d.entry.kind !== "symlink") return { name: d.name, kind };
    const link = inside(realRoot, d.entry.resolved.real) ? "inside" : "outside";
    return { name: d.name, kind, link };
  };
  return (dir) => {
    const listed = view.list(
      dir === "" ? view.root : joinUnder(view.root, dir),
    );
    return listed.kind === "entries" ? listed.entries.map(dirEntry) : [];
  };
}

/**
 * The {@link HookReads} the disk scan used to build from `node:fs` directly:
 * `exists` follows links (`existsSync`: a dead link or a loop is absent),
 * `read` is a file's text or `""` when it cannot be read, and `list` gives the
 * entry names in the source's order. `list` throws for a path that is not a
 * listable directory, as `readdirSync` did: its contract is to be asked only
 * for a path `exists` answered, and a file there failed the scan loudly before.
 */
export function hookDiskOf(view: FileView): HookReads {
  return {
    exists: (absPath) => view.entry(absPath).kind === "present",
    read: (absPath) => {
      const got = view.read(absPath);
      return got.kind === "text" ? got.text : "";
    },
    list: (absPath) => {
      const listed = view.list(absPath);
      if (listed.kind !== "entries")
        throw new Error(`cannot list ${absPath}: ${listed.kind}`);
      return listed.entries.map((e) => e.name);
    },
  };
}

/**
 * Whether a path is a directory, read through a link as `statSync` reads it: a
 * link to a directory is one, a dead link or an unreadable path is not.
 */
export function isDirectoryIn(view: FileView): (path: string) => boolean {
  return (path) => {
    const at = view.entry(path);
    if (at.kind !== "present") return false;
    const { entry } = at;
    return (
      entry.kind === "dir" ||
      (entry.kind === "symlink" && entry.resolved.kind === "dir")
    );
  };
}

/** One segment applied to the segments before it: `..` drops one, `""` and `.` none. */
function step(acc: readonly string[], s: string): readonly string[] {
  if (s === "..") return acc.slice(0, -1);
  return s === "" || s === "." ? acc : [...acc, s];
}

/** A path's segments with `""` and `.` dropped and `..` applied. */
function segmentsOf(path: string): readonly string[] {
  return path.split("/").reduce<readonly string[]>(step, []);
}

/**
 * `path` relative to `root`, `/`-separated (`""` for the root itself), or
 * undefined when `path` is not `root` or below it. Both are absolute POSIX
 * paths; `.` and `..` segments are applied first.
 */
export function relativeUnder(root: string, path: string): string | undefined {
  const top = segmentsOf(root);
  const at = segmentsOf(path);
  return top.every((s, i) => at[i] === s)
    ? at.slice(top.length).join("/")
    : undefined;
}

/**
 * `rel` normalized under `root` (`./a//b` → `a/b`, `""` for the root), or
 * undefined when its `..` segments leave `root`: a key that escapes is not
 * quietly read as a path inside.
 */
export function relInside(root: string, rel: string): string | undefined {
  return relativeUnder(root, joinUnder(root, rel));
}

/** The absolute path of a `/`-separated `rel` under `root` (`""` is the root). */
export function joinUnder(root: string, rel: string): string {
  const base = `/${segmentsOf(root).join("/")}`;
  if (rel === "") return base;
  return base === "/" ? `/${rel}` : `${base}/${rel}`;
}

/** Every proper ancestor of a `/`-separated relative path, outermost first (`a/b/c` → `a`, `a/b`). */
export function ancestorsOf(rel: string): readonly string[] {
  const parts = rel.split("/");
  return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join("/"));
}
