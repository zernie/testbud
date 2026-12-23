/**
 * Which harness a command runs as, and why (#1025): the selection's states,
 * how the evidence maps onto them, and the lines a command prints about it.
 * Pure — the registry ({@link ../adapter-registry.ts}) reads the repository and
 * the config, and hands the facts in.
 *
 * Precedence: `--harness=` > `.testbudrc.json#harnesses` > the repository's OWN
 * files. A shared file never decides, so a repository with only shared files
 * (or none) is `needs-choice`: the caller asks a person or refuses with the
 * fix, never guesses.
 */
import type { HarnessAdapter } from "./core/adapter.js";
import type {
  HarnessEvidence,
  NonEmpty,
  OwnEvidence,
} from "./core/harness-evidence.js";

/**
 * WHY a harness was chosen, printed beside it (`Harness: codex (from
 * .codex/config.toml)`) so a reader can check the answer instead of trusting it.
 */
export type HarnessBasis =
  | { readonly kind: "flag" }
  | { readonly kind: "config" }
  | { readonly kind: "evidence"; readonly path: string };

/** Why no harness could be chosen: only shared files, or nothing at all. */
export type NeedsChoiceReason = "shared-only" | "none";

/**
 * The adapter chosen for a single-dialect operation, or why none could be.
 * A discriminated union so each state carries exactly its facts:
 *
 * - `one` — one harness, chosen by `basis`;
 * - `several` — more than one applies (several declared, or own files of
 *   several); `adapter` is the one used and `notice` says so, never silently;
 * - `needs-choice` — no flag, no declaration, and no harness's OWN files: the
 *   caller asks a person or refuses with {@link harnessRefusal}. Never a guess.
 */
export type HarnessSelection =
  | {
      readonly kind: "one";
      readonly adapter: HarnessAdapter;
      readonly basis: HarnessBasis;
    }
  | {
      readonly kind: "several";
      readonly adapter: HarnessAdapter;
      readonly basis: HarnessBasis;
      readonly notice: string;
    }
  | NeedsChoice;

/** No harness could be chosen — see {@link HarnessSelection}. */
export interface NeedsChoice {
  readonly kind: "needs-choice";
  readonly reason: NeedsChoiceReason;
  /** Who could be meant: the readers of the shared files, or every registered harness. */
  readonly candidates: NonEmpty<HarnessAdapter>;
  /** The shared files found (empty for `none`). */
  readonly paths: readonly string[];
}

/**
 * A `.testbudrc.json` declaring each of `names`, ready to paste: built from the
 * detected names, so it is never a placeholder and never a removed key (#764).
 * It ends the line it is printed on, so a reader can lift it whole.
 */
function harnessesSnippet(names: readonly string[]): string {
  return JSON.stringify({
    harnesses: Object.fromEntries(names.map((n) => [n, {}])),
  });
}

/** Own evidence of one harness is `ok`; of several, the strongest with a notice. */
function ownSelection(found: NonEmpty<OwnEvidence>): HarnessSelection {
  const [top, ...rest] = found;
  const basis = { kind: "evidence", path: top.path } as const;
  if (rest.length === 0) return { kind: "one", adapter: top.adapter, basis };
  const names = found.map((e) => e.adapter.name);
  const files = found.map((e) => `${e.adapter.name}: ${e.path}`).join(", ");
  return {
    kind: "several",
    adapter: top.adapter,
    basis,
    notice: `repo has files of ${names.join(", ")} (${files}) — reading it as ${top.adapter.name}; pick one with --harness=, or declare the ones you target in .testbudrc.json: ${harnessesSnippet(names)}`,
  };
}

/**
 * The selection a repository's evidence alone gives; `all` are the candidates
 * when there is no evidence at all (every registered harness).
 */
export function selectionOf(
  evidence: HarnessEvidence,
  all: NonEmpty<HarnessAdapter>,
): HarnessSelection {
  switch (evidence.kind) {
    case "own":
      return ownSelection(evidence.found);
    case "shared-only":
      return needsChoice(evidence.kind, evidence.candidates, evidence.paths);
    case "none":
      return needsChoice(evidence.kind, all, []);
  }
}

/** The `needs-choice` selection for `reason`. */
function needsChoice(
  reason: NeedsChoiceReason,
  candidates: NonEmpty<HarnessAdapter>,
  paths: readonly string[],
): NeedsChoice {
  return { kind: "needs-choice", reason, candidates, paths };
}

/** Where a basis came from, as a reader would find it. */
export function basisText(basis: HarnessBasis): string {
  switch (basis.kind) {
    case "flag":
      return "--harness=";
    case "config":
      return ".testbudrc.json";
    case "evidence":
      return basis.path;
  }
}

/** `Harness: <name> (from <basis>)` — the line audit, lint and init print. */
export function harnessLine(name: string, basis: HarnessBasis): string {
  return `Harness: ${name} (from ${basisText(basis)})`;
}

/** `path` for inside single quotes: each `'` closes, escapes itself, reopens. */
const escapeQuotes = (path: string): string => path.replaceAll("'", `'\\''`);

/** `path` as one shell word: as it is when it holds nothing a shell reads, else quoted. */
const shellWord = (path: string): string =>
  /^[\w./:@%+-]+$/.test(path) ? path : `'${escapeQuotes(path)}'`;

/**
 * The command that ends a `needs-choice` for good, one per candidate, each
 * runnable exactly as printed: `init` with that harness named, which records
 * it. The config a command reads is the cwd's, so a target elsewhere is
 * entered first.
 */
function harnessFixes(
  sel: NeedsChoice,
  where: Readonly<{ target: string; cwd: string }>,
): readonly string[] {
  const enter =
    where.target === where.cwd ? "" : `cd ${shellWord(where.target)} && `;
  return sel.candidates.map(
    (a) => `${enter}npx testbud init --harness=${a.name}`,
  );
}

/**
 * What a command prints when it cannot choose a harness: why, how to choose
 * for one run, then one command per candidate, alone on its line
 * ({@link harnessFixes}), so a reader copies it whole. Built from the
 * candidates, never a hard-coded name. It names no command without its
 * `--harness=`: a bare `testbud init` refuses in the same repository (#1165).
 */
export function harnessRefusal(
  sel: NeedsChoice,
  where: Readonly<{ target: string; cwd: string }>,
): string {
  const reason =
    sel.reason === "shared-only"
      ? `only files several tools read (${sel.paths.join(", ")})`
      : "no harness's own files found";
  return [
    `✗ cannot tell which harness this repo targets: ${reason}. Set it up for one (or add --harness=<name> to your command, for one run):`,
    ...harnessFixes(sel, where).map((c) => `  ${c}`),
  ].join("\n");
}

/**
 * The harness Enter accepts at a terminal: the only candidate, when there is
 * exactly one. With several, Enter names none of them.
 */
export function soleCandidate(sel: NeedsChoice): HarnessAdapter | undefined {
  const [only, ...rest] = sel.candidates;
  return rest.length === 0 ? only : undefined;
}

/**
 * What Enter accepts at `init`'s question: the harnesses with own files, else
 * the only one that could be meant. Never used headless: a shared file decides
 * nothing without a person's Enter.
 */
export function enterDefaults(
  evidence: HarnessEvidence,
  all: NonEmpty<HarnessAdapter>,
): readonly HarnessAdapter[] {
  if (evidence.kind === "own") return evidence.found.map((e) => e.adapter);
  const sel = selectionOf(evidence, all);
  const sole = isNeedsChoice(sel) ? soleCandidate(sel) : undefined;
  return sole === undefined ? [] : [sole];
}

/** The adapter a selection runs with, or `undefined` when it needs a choice. */
export function selectedAdapter(
  sel: HarnessSelection,
): HarnessAdapter | undefined {
  return isNeedsChoice(sel) ? undefined : sel.adapter;
}

/** Is this a selection (or an install's set) that could not choose? */
export function isNeedsChoice(
  x: HarnessSelection | HarnessAdapterSet,
): x is NeedsChoice {
  return x.kind === "needs-choice";
}

/** The adapters an install fans out to, or why there are none. */
export type HarnessAdapterSet =
  | { readonly kind: "chosen"; readonly adapters: NonEmpty<HarnessAdapter> }
  | NeedsChoice;
