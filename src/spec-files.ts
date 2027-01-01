/**
 * The specs of a repository (`RepoFacts.specs`): which there are, what each
 * says, and what running it gives. Running one executes the user's code, so the
 * two functions that do it are handed in.
 */
import { posix } from "node:path";

import { isNonNullish } from "remeda";

import type { FileView } from "./core/file-view.js";
import type { RepoPath } from "./core/frame.js";
import { withIgnored } from "./core/glob-ignore.js";
import { specFileInStamp } from "./core/integrity-header.js";
import { inOrder } from "./core/in-order.js";
import { once } from "./core/once.js";
import { findSimilarRules } from "./core/proofs.js";
import { NEAR_DUPLICATE, type SpecFile } from "./core/repo-facts.js";
import type { InstructionFileSpec } from "./core/spec.js";
import type { RepoSource } from "./repo-source.js";

/** What running specs gives; each takes a spec's path from the root. */
export interface SpecRuns {
  /** An instruction spec; null for another kind, and where it does not load. */
  readonly load: (spec: string) => Promise<InstructionFileSpec | null>;
  /** Compiles it again and writes nothing; null: it cannot be compiled, which is `compile`'s to say. */
  readonly compile: (
    spec: string,
  ) => Promise<Awaited<ReturnType<SpecFile["compiled"]>>>;
}

const textIn = (view: FileView, path: string): string | undefined => {
  const read = view.read(posix.join(view.root, path));
  return read.kind === "text" ? read.text : undefined;
};

/**
 * `of` for each path, asked together on the first question and one after the
 * other: one program runs the specs, and its time limit counts from the asking.
 */
function askedOnce<T>(
  paths: readonly string[],
  of: (path: string) => Promise<T>,
): (path: string) => Promise<T | undefined> {
  const all = once(async () =>
    Object.fromEntries(
      await inOrder(paths, async (p) => [p, await of(p)] as const),
    ),
  );
  return async (path) => (await all())[path];
}

/** The specs behind the named files: the one each file's stamp names, else the one beside it. */
const specsBehind = (
  view: FileView,
  named: readonly RepoPath[],
): readonly string[] =>
  named.map(
    (file) => specFileInStamp(textIn(view, file) ?? "") ?? `${file}.spec.ts`,
  );

/** The file a spec compiles to. */
const targetOf = (spec: string): string => spec.replace(/\.spec\.ts$/, "");

/** Each pair of a spec's rules that say nearly the same. */
const similarIn = (spec: InstructionFileSpec | null | undefined) =>
  findSimilarRules({ ...spec?.rules }, NEAR_DUPLICATE).map(
    ({ idA, idB, distance }) => ({ a: idA, b: idB, distance }),
  );

/** Every `*.md.spec.ts` the config does not leave out. */
const specPaths = ({
  view,
  excludes,
}: Readonly<Pick<RepoSource, "view" | "excludes">>): readonly string[] =>
  view.glob("**/*.md.spec.ts", {
    cwd: view.root,
    dot: true,
    ignore: withIgnored(["**/node_modules/**"], excludes.globIgnore),
  });

/** The specs of a repository, and the instruction specs among them loaded. */
export interface SpecFacts {
  readonly files: readonly SpecFile[];
  readonly loaded: () => Promise<readonly InstructionFileSpec[]>;
}

/** What each spec says when it is run, each run once and only when asked. */
function runsOf(
  view: FileView,
  paths: readonly string[],
  runs: SpecRuns,
): Readonly<{
  load: (path: string) => Promise<InstructionFileSpec | null | undefined>;
  compile: (path: string) => ReturnType<SpecRuns["compile"]>;
}> {
  const written = paths.filter(
    (spec) =>
      view.entry(posix.join(view.root, targetOf(spec))).kind === "present",
  );
  const compiled = askedOnce(written, runs.compile);
  return {
    load: askedOnce(paths, runs.load),
    compile: async (path) => (await compiled(path)) ?? null,
  };
}

/** Every spec of the repository; none is run before a question needs it. */
export function specFacts(
  from: Readonly<Pick<RepoSource, "view" | "excludes" | "named" | "runs">>,
): SpecFacts {
  const { view, named } = from;
  const paths = specPaths(from);
  const asked = named === null ? paths : specsBehind(view, named);
  const { load, compile } = runsOf(view, paths, from.runs);
  return {
    files: paths.map((path) => ({
      path,
      target: targetOf(path),
      asked: asked.includes(path),
      source: () => textIn(view, path) ?? "",
      compiled: () => compile(path),
      similarRules: async () => similarIn(await load(path)),
    })),
    loaded: async () =>
      (await Promise.all(paths.map(load))).filter(isNonNullish),
  };
}
