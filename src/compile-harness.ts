/**
 * Which harnesses `compile` writes one spec for, and what happens when they
 * disagree (#1438). `lint` re-derives a spec's findings through the same two
 * functions, so the two verbs cannot name different harnesses for one spec.
 *
 * The spec's own path says who loads the result: `CLAUDE.md.spec.ts` is the
 * instruction file of the harness that reads `CLAUDE.md`, and a skill belongs to
 * the harness whose layout holds its folder. Only a path several harnesses load,
 * or none does, is compiled under each selected harness; a harness without
 * subagents is never asked about one.
 */
import type { HarnessAdapter } from "./core/adapter.js";
import type { CompileError } from "./core/compile.js";
import type { SurfaceKind } from "./core/layout.js";
import type { SpecKind } from "./core/spec.js";
import {
  mapNonEmpty,
  nonEmpty,
  type NonEmpty,
} from "./core/harness-evidence.js";
import {
  everyReader,
  harnessesSnippet,
  type HarnessSelection,
  type SelectedHarness,
} from "./harness-selection.js";
import { harnessesLoading, instructionReadersOf } from "./harness-of-path.js";
import { harnessWithBasis } from "./single-harness.js";

/** The harnesses one spec compiles under; never none. */
export type SpecHarnesses = NonEmpty<HarnessAdapter>;

/** `--harness=` chose this harness, so it is the only one the run may use. */
const isTyped = (h: SelectedHarness): boolean => h.basis.kind === "flag";

/** Several harnesses read off the repository's files, with none declared. */
const isUndeclared = (harnesses: readonly SelectedHarness[]): boolean =>
  harnesses.length > 1 && harnesses.every((h) => h.basis.kind === "evidence");

/**
 * Why `compile` stops before it writes anything, or undefined when it may run:
 * a repository with files of several harnesses that declares none does not say
 * whose files to write.
 */
export function undeclaredRefusal(sel: HarnessSelection): string | undefined {
  if (sel.kind === "needs-choice" || !isUndeclared(sel.harnesses))
    return undefined;
  const names = sel.harnesses.map((h) => h.adapter.name);
  const found = sel.harnesses.map(harnessWithBasis).join(", ");
  const flags = names.map((n) => `--harness=${n}`).join(" or ");
  return [
    `✗ this repo has files of several harnesses (${found}) and declares none, so compile cannot tell which to write for.`,
    `  Declare the ones you target in .testbudrc.json: ${harnessesSnippet(names)}`,
    `  or name one for this run: ${flags}`,
  ].join("\n");
}

/** Those of `loaders` that are selected, or all of them when none is. */
function selectedFirst(
  loaders: readonly HarnessAdapter[],
  selected: NonEmpty<HarnessAdapter>,
): NonEmpty<HarnessAdapter> {
  const both = loaders.filter((a) => selected.includes(a));
  return nonEmpty(both) ?? nonEmpty(loaders) ?? selected;
}

/** The adapters of a selection, or every candidate when nothing was chosen. */
const selectedAdapters = (sel: HarnessSelection): NonEmpty<HarnessAdapter> =>
  mapNonEmpty(everyReader(sel), (h) => h.adapter);

/** The surface each kind of spec compiles to; absent for one no layout has a folder for. */
const SURFACE_OF: Readonly<Partial<Record<SpecKind, SurfaceKind>>> = {
  skill: "skill",
  agent: "agent",
};

/** Those of `harnesses` that have the surface `kind` compiles to, or all when none has. */
function withSurfaceOf(
  kind: SpecKind,
  harnesses: NonEmpty<HarnessAdapter>,
): NonEmpty<HarnessAdapter> {
  const surface = SURFACE_OF[kind];
  if (surface === undefined) return harnesses;
  const have = harnesses.filter(
    (a) => a.layout.surfaces[surface] !== undefined,
  );
  return nonEmpty(have) ?? harnesses;
}

/** The spec being compiled: where its file goes, and what kind it is. */
export interface SpecTarget {
  /** Repo-relative, without `.spec.ts`. */
  readonly target: string;
  readonly kind: SpecKind;
}

/**
 * The harnesses a spec compiles under. An instruction file is its own
 * harness's whatever was typed; `--harness=` decides for every other spec.
 */
export function harnessesOfSpec(
  { target, kind }: SpecTarget,
  sel: HarnessSelection,
  registered: readonly HarnessAdapter[],
): NonEmpty<HarnessAdapter> {
  const selected = selectedAdapters(sel);
  const typed = sel.kind === "chosen" && sel.harnesses.some(isTyped);
  const readers =
    typed && instructionReadersOf(target, registered).length === 0
      ? selected
      : selectedFirst(harnessesLoading(target, registered), selected);
  return withSurfaceOf(kind, readers);
}

/** What one harness's compile of a spec found; its bytes are read by the caller. */
interface CompileOutcome {
  readonly errors: readonly CompileError[];
  readonly warnings: readonly CompileError[];
}

/** One compile that stands for every harness: any result, and all the findings. */
export interface AgreedCompile<R> extends CompileOutcome {
  /** To be written only when `errors` is empty. */
  readonly result: R;
}

/** Each finding once, however many harnesses report it. */
export const distinctFindings = (
  findings: readonly CompileError[],
): readonly CompileError[] =>
  findings.filter(
    (f, i) =>
      findings.findIndex(
        (g) => g.type === f.type && g.message === f.message,
      ) === i,
  );

/** The error for harnesses that would each write other bytes to one path. */
const conflict = (names: readonly string[]): Readonly<CompileError> => ({
  type: "harness-conflict",
  message: `${names.join(", ")} do not want the same file here, and one path holds one. Move the spec to a folder only the harnesses that agree load, or compile it for one with --harness=<name>.`,
});

/** What compiles one spec for one harness, and the text it would write. */
export interface SpecCompiler<R> {
  readonly compile: (adapter: HarnessAdapter) => Promise<R>;
  readonly textOf: (result: R) => string;
}

/**
 * Compile a spec under each of `harnesses` and answer once: every harness's
 * findings, and an error when a clean compile would write different bytes for
 * two of them.
 */
export async function compileForEach<R extends CompileOutcome>(
  harnesses: NonEmpty<HarnessAdapter>,
  { compile, textOf }: SpecCompiler<R>,
): Promise<AgreedCompile<R>> {
  const [first, ...rest] = harnesses;
  const result = await compile(first);
  const others = await Promise.all(rest.map(compile));
  const all = [result, ...others];
  const errors = distinctFindings(all.flatMap((r) => r.errors));
  const agree = others.every((r) => textOf(r) === textOf(result));
  return {
    result,
    warnings: distinctFindings(all.flatMap((r) => r.warnings)),
    errors:
      errors.length > 0 || agree
        ? errors
        : [conflict(harnesses.map((a) => a.name))],
  };
}
