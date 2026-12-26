/**
 * Which harnesses a command runs for, and why (#1025, #1438): the selection's
 * states, how the evidence maps onto them, and the lines a command prints about
 * it. Pure — the registry ({@link ../adapter-registry.ts}) reads the repository
 * and the config, and hands the facts in.
 *
 * Precedence: `--harness=` > `.testbudrc.json#harnesses` > the repository's OWN
 * files. A shared file never decides, so a repository with only shared files
 * (or none) is `needs-choice`: the caller asks a person or refuses with the
 * fix, never guesses.
 *
 * A repository two harnesses read is BOTH of them, in registry order: a command
 * goes over the list, and one that can run a single harness asks
 * `singleHarness` (./single-harness.ts), which refuses rather than pick.
 */
import type { HarnessAdapter } from "./core/adapter.js";
import {
  mapNonEmpty,
  type HarnessEvidence,
  type NonEmpty,
  type OwnEvidence,
} from "./core/harness-evidence.js";

import { toolsOf, type OtherToolFile } from "./core/other-tool.js";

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

/** A harness to read a repository as, with the extra surface roots declared under it. */
export interface DeclaredHarness {
  readonly adapter: HarnessAdapter;
  /** Normalized `.testbudrc.json#harnesses.<name>.roots`; empty when none are declared. */
  readonly roots: readonly string[];
}

/** One harness of a selection, and what selected it. */
export interface SelectedHarness extends DeclaredHarness {
  readonly basis: HarnessBasis;
}

/** At least one harness applies: every one of them, in registry order. */
export interface ChosenHarnesses {
  readonly kind: "chosen";
  readonly harnesses: NonEmpty<SelectedHarness>;
}

/**
 * The harnesses a command runs for, or why there are none:
 *
 * - `chosen` — the one `--harness=` names, else every declared one, else every
 *   one with files of its own. Registry order, never the config's key order, so
 *   two spellings of one config cannot give two answers;
 * - `needs-choice` — no flag, no declaration, and no harness's OWN files: the
 *   caller asks a person or refuses with {@link harnessRefusal}. Never a guess.
 */
export type HarnessSelection = ChosenHarnesses | NeedsChoice;

/** No harness could be chosen — see {@link HarnessSelection}. */
export interface NeedsChoice {
  readonly kind: "needs-choice";
  readonly reason: NeedsChoiceReason;
  /** Who could be meant: the readers of the shared files, or every registered harness. */
  readonly candidates: NonEmpty<HarnessAdapter>;
  /** The shared files found (empty for `none`). */
  readonly paths: readonly string[];
  /** The agent files here that belong to a tool testbud does not support yet. */
  readonly unsupported: readonly OtherToolFile[];
  /** The files here a harness would load once it is chosen (`skills/x/SKILL.md`). */
  readonly loadable: readonly string[];
}

/**
 * A `.testbudrc.json` declaring each of `names`, ready to paste: built from the
 * detected names, so it is never a placeholder and never a removed key (#764).
 * It ends the line it is printed on, so a reader can lift it whole.
 */
export function harnessesSnippet(names: readonly string[]): string {
  return JSON.stringify({
    harnesses: Object.fromEntries(names.map((n) => [n, {}])),
  });
}

/** The harness one piece of own evidence selects. */
const selectedBy = (own: OwnEvidence): SelectedHarness => ({
  adapter: own.adapter,
  roots: [],
  basis: { kind: "evidence", path: own.path },
});

/** Every harness with own files, in the registry order `found` is in. */
function ownSelection(found: NonEmpty<OwnEvidence>): ChosenHarnesses {
  return { kind: "chosen", harnesses: mapNonEmpty(found, selectedBy) };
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
  return {
    kind: "needs-choice",
    reason,
    candidates,
    paths,
    unsupported: [],
    loadable: [],
  };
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

/** `Harness: <name> (from <basis>)`, every one of them on the one line. */
export function harnessLine(harnesses: NonEmpty<SelectedHarness>): string {
  const each = harnesses.map(
    ({ adapter, basis }) => `${adapter.name} (from ${basisText(basis)})`,
  );
  return `${each.length === 1 ? "Harness" : "Harnesses"}: ${each.join(", ")}`;
}

/** What selected each harness, by its name: what a report's reader is told. */
export const basisByName = (
  harnesses: NonEmpty<SelectedHarness>,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    harnesses.map(({ adapter, basis }) => [adapter.name, basisText(basis)]),
  );

/** `path` for inside single quotes: each `'` closes, escapes itself, reopens. */
const escapeQuotes = (path: string): string => path.replaceAll("'", `'\\''`);

/** `path` as one shell word: as it is when it holds nothing a shell reads, else quoted. */
export const shellWord = (path: string): string =>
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

/** `a`, `a and b`, `a, b and c`. */
function listed(names: readonly string[]): string {
  const last = names.at(-1) ?? "";
  const before = names.slice(0, -1).join(", ");
  return before === "" ? last : `${before} and ${last}`;
}

/** `GitHub Copilot is not supported yet (.github/copilot-instructions.md, +2 more)`. */
export function unsupportedText(files: readonly OtherToolFile[]): string {
  const tools = toolsOf(files);
  const [first] = files;
  const more = files.length > 1 ? `, +${String(files.length - 1)} more` : "";
  const are = tools.length === 1 ? "is" : "are";
  return `${listed(tools)} ${are} not supported yet (${first?.path ?? ""}${more})`;
}

/**
 * Are an unsupported tool's files the only agent files here? Then naming a
 * harness finds nothing to check, so nobody is asked to name one.
 */
export const onlyUnsupported = (sel: NeedsChoice): boolean =>
  sel.reason === "none" &&
  sel.unsupported.length > 0 &&
  sel.loadable.length === 0;

/**
 * What a command prints when it cannot choose a harness: why, how to choose
 * for one run, then one command per candidate, alone on its line
 * ({@link harnessFixes}), so a reader copies it whole. Built from the
 * candidates, never a hard-coded name. It names no command without its
 * `--harness=`: a bare `testbud init` refuses in the same repository (#1165).
 * A repository of only an unsupported tool's files gets one line instead: every
 * one of those commands would find nothing there (#1432).
 */
export function harnessRefusal(
  sel: NeedsChoice,
  where: Readonly<{ target: string; cwd: string }>,
): string {
  if (onlyUnsupported(sel)) {
    const supported = sel.candidates.map((a) => a.name).join(", ");
    return `✗ ${unsupportedText(sel.unsupported)}, and there are no other agent files here, so nothing was checked. Supported: ${supported} (\`npx testbud init --harness=<name>\` sets one up)`;
  }
  const reason =
    sel.reason === "shared-only"
      ? `only files several tools read (${sel.paths.join(", ")})`
      : "no harness's own files found";
  return [
    `✗ cannot tell which harness this repo targets: ${reason}. If it uses one of these, set it up (or add --harness=<name> to your command, for one run):`,
    ...harnessFixes(sel, where).map((c) => `  ${c}`),
    ...(sel.unsupported.length > 0
      ? [`  ${unsupportedText(sel.unsupported)}`]
      : []),
  ].join("\n");
}

/** The harnesses the repository's own files point at, one `name (file)` each. */
const foundText = (harnesses: NonEmpty<SelectedHarness>): string =>
  harnesses
    .map(({ adapter, basis }) => `${adapter.name} (${basisText(basis)})`)
    .join(", ");

/**
 * Why `lint` stops: nobody said which harnesses the repository uses. `lint` is
 * what CI gates on, and one that reads only what it can guess passes a
 * repository half of which it never opened. It names what the repository's own
 * files point at, with the line to paste; undefined when a flag or the config
 * says.
 */
export function unlistedRefusal(
  sel: HarnessSelection,
  where: Readonly<{ target: string; cwd: string }>,
): string | undefined {
  if (isNeedsChoice(sel)) return harnessRefusal(sel, where);
  if (sel.harnesses.every((h) => h.basis.kind !== "evidence")) return undefined;
  const names = sel.harnesses.map((h) => h.adapter.name);
  const file =
    where.target === where.cwd
      ? ".testbudrc.json"
      : `${where.target}/.testbudrc.json`;
  return [
    `✗ lint needs to know which agents this repo uses. Found: ${foundText(sel.harnesses)}.`,
    `  Add to ${file}:  ${harnessesSnippet(names)}`,
  ].join("\n");
}

/**
 * One line per harness whose own files are here and that `harnesses`, a list
 * somebody wrote, leaves out: the list was right once and the repository moved
 * on. Nothing for a run the flag narrowed, or one that read the files itself.
 */
export function unlistedNotes(
  harnesses: NonEmpty<SelectedHarness>,
  evidence: HarnessEvidence,
): readonly string[] {
  if (evidence.kind !== "own") return [];
  if (harnesses.some((h) => h.basis.kind !== "config")) return [];
  const listed = harnesses.map((h) => h.adapter.name);
  return evidence.found
    .filter(({ adapter }) => !listed.includes(adapter.name))
    .map(
      ({ adapter: { name }, path }) =>
        `ℹ this repo also has ${name} files (${path}), but .testbudrc.json doesn't list ${name}`,
    );
}

/**
 * What Enter accepts at `init`'s question: the harnesses with own files. A
 * file several tools read suggests none, even when testbud knows one reader of
 * it: the repository may be for a tool testbud does not know.
 */
export const enterDefaults = (
  evidence: HarnessEvidence,
): readonly HarnessAdapter[] =>
  evidence.kind === "own" ? evidence.found.map((e) => e.adapter) : [];

/** Is this a selection that could not choose? */
export function isNeedsChoice(sel: HarnessSelection): sel is NeedsChoice {
  return sel.kind === "needs-choice";
}

/** The selection of one harness its config names, or is about to. */
export const configured = (adapter: HarnessAdapter): ChosenHarnesses => ({
  kind: "chosen",
  harnesses: [{ adapter, roots: [], basis: { kind: "config" } }],
});

/** A harness with no extra surface roots. */
export const withoutRoots = (adapter: HarnessAdapter): DeclaredHarness => ({
  adapter,
  roots: [],
});

/**
 * Every harness that may read the repository: the chosen ones, or every
 * candidate when nothing chose. For a caller that only reads and must never
 * refuse (a recorder, an edit nudge); a writer refuses on `needs-choice`.
 */
export function everyReader(sel: HarnessSelection): NonEmpty<DeclaredHarness> {
  return isNeedsChoice(sel)
    ? mapNonEmpty(sel.candidates, withoutRoots)
    : sel.harnesses;
}
