/**
 * What `lint` says, as ONE read-only value: a list of {@link LogEntry}. The
 * human log, the GitHub annotations, `--json`, the totals, `--summary` and the
 * exit code are each computed from that list, so none of them can disagree with
 * another (#183, #767, #390). A check returns its entries; only the command
 * prints them.
 *
 * Three kinds of finding, one glyph each:
 * - `error` (`✗`) and `warning` (`⚠`) are findings, summed into the total;
 * - `unchecked` (`?`) is a reference the run could NOT check (no evidence, not a
 *   pass and not a failure, #946). It is its own bucket, never a finding.
 *
 * A FATAL result is not a finding and has no rule: the run could not trust its
 * input (a compiled file edited after compile, a path argument that does not
 * exist). It is never configurable and always exits 2, like a parse error in a
 * linter.
 */
import type { RepoPath } from "./core/frame.js";
import { EXIT } from "./core/exit-code.js";
import { isNonNullish } from "remeda";

import type { NonEmpty } from "./core/harness-evidence.js";
import { pluralizeLabel } from "./score-core.js";

export type FindingKind = "error" | "warning" | "unchecked";

/**
 * One finding line `lint` printed (or, when silent, would have printed). `R` is
 * the rule-id type the composition root hands in, so a finding names a rule of
 * the shipped set.
 */
export interface PrintedFinding<R extends string = string> {
  /** The rule that produced it. */
  readonly rule: R;
  readonly kind: FindingKind;
  /** The line's text after its glyph, exactly as printed. */
  readonly message: string;
  /** A record is one finding; the field stays for a consumer that adds it up. */
  readonly count: 1;
  /** The harnesses it holds for; absent when it holds for every one of the run. */
  readonly harnesses?: readonly string[];
  /** The file it sits in: names the harnesses when `harnesses` does not. */
  readonly file?: string;
}

/** A fatal result: not a finding, no rule, always exit 2. */
export interface FatalResult {
  readonly message: string;
}

export interface FindingTotals {
  /** errors + warnings. */
  readonly findings: number;
  readonly errors: number;
  readonly warnings: number;
  /** References the run could not check — not findings. */
  readonly unchecked: number;
  /** Fatal results — not findings; any one exits 2. */
  readonly fatal: number;
}

/** The glyph a kind is printed with. */
export function markFor(kind: FindingKind): "✗" | "⚠" | "?" {
  switch (kind) {
    case "error":
      return "✗";
    case "warning":
      return "⚠";
    case "unchecked":
      return "?";
  }
}

/** A rule severity's finding kind. */
export function kindOfSeverity(sev: "error" | "warn"): "error" | "warning" {
  return sev === "error" ? "error" : "warning";
}

/**
 * What GitHub shows on the pull request, and where. Never at which level: that
 * is the entry's to say, so an annotation cannot disagree with its line.
 *
 * `file` is a {@link RepoPath}, not a `string` (#281): GitHub resolves it
 * against the checked-out repository, so a path relative to a nested bundle, or
 * an absolute machine path, lands on a missing file or on the wrong one. Such a
 * path does not compile here; it goes through `core/frame.ts` first.
 */
export interface OnGitHub {
  readonly message: string;
  readonly file?: RepoPath;
  readonly line?: number;
}

/** An annotation with its level. `notice` is for what is reported and never gates. */
interface Annotation extends OnGitHub {
  readonly level: "error" | "warning" | "notice";
}

/** A finding that counts. */
export type Counted<R extends string = string> = PrintedFinding<R> & {
  readonly kind: "error" | "warning";
};

/** One finding, on a line of its own. */
export interface FindingEntry<R extends string = string> {
  readonly kind: "finding";
  readonly finding: Counted<R>;
  /** The line in the log, where that is shorter than the message. */
  readonly shown?: string;
  readonly github?: OnGitHub;
}

/** What a rule says and nobody counts, so it can never be an error. */
export interface NoteEntry {
  readonly kind: "note";
  readonly message: string;
  readonly github?: OnGitHub & { readonly level: "warning" | "notice" };
}

/**
 * One thing a check says, in the order the log prints it. An entry holds what
 * is so; its mark, its number and its annotation's level are read off that, so
 * a `✗` nobody counts has no way to be written:
 * - `text`: words that count as nothing (a heading, a `✓`), made by {@link plain};
 * - `more`: what a long list leaves out, said as a number;
 * - `together`: the one annotation for findings the log has already shown;
 * - `unchecked`: what the run could not look at;
 * - `fatal`: the run cannot trust its input;
 * - `refusal`: a finding that stops what the user asked for, so it goes to
 *   stderr under every output format;
 * - `reminder`: a command to run, for `--summary`, `--json` and the annotations.
 */
export type LogEntry<R extends string = string> =
  | { readonly kind: "text"; readonly text: string }
  | FindingEntry<R>
  | NoteEntry
  | {
      readonly kind: "more";
      readonly left: NonEmpty<FindingEntry<R> | NoteEntry>;
    }
  | {
      readonly kind: "together";
      readonly findings: NonEmpty<Counted<R>>;
      readonly what: string;
    }
  | {
      readonly kind: "unchecked";
      readonly finding: PrintedFinding<R> & { readonly kind: "unchecked" };
    }
  | {
      readonly kind: "fatal";
      readonly message: string;
      /** What stands before the line's glyph; two spaces unless it says more. */
      readonly indent?: string;
      readonly github?: OnGitHub;
    }
  | {
      readonly kind: "refusal";
      readonly finding: Counted<R> & { readonly kind: "error" };
    }
  | { readonly kind: "reminder"; readonly message: string };

/** Words without the mark of a finding: `plain("✗ …")` does not compile. */
type Unmarked<W extends string> = W extends `${string}${"✗" | "⚠"}${string}`
  ? never
  : W;

/** Words of the log that count as nothing. */
export const plain = <const W extends string>(
  words: W & Unmarked<W>,
): LogEntry<never> => ({ kind: "text", text: words });

/** The findings of a run, in the order they were said. */
export const findingsIn = <R extends string>(
  log: readonly LogEntry<R>[],
): readonly PrintedFinding<R>[] =>
  log.flatMap((e) => {
    switch (e.kind) {
      case "finding":
      case "unchecked":
      case "refusal":
        return [e.finding];
      case "more":
        return findingsIn(e.left);
      case "text":
      case "note":
      case "together":
      case "fatal":
      case "reminder":
        return [];
    }
  });

/** What makes the run untrustworthy. */
export const fatalIn = (log: readonly LogEntry[]): readonly FatalResult[] =>
  log.flatMap((e) => (e.kind === "fatal" ? [{ message: e.message }] : []));

/** The commands the run asks the reader to run. */
export const remindersIn = (log: readonly LogEntry[]): readonly string[] =>
  log.flatMap((e) => (e.kind === "reminder" ? [e.message] : []));

/** One finding's line, its glyph from its kind, so no other can be printed. */
const glyphed = (f: PrintedFinding, indent = "  "): string =>
  `${indent}${markFor(f.kind)} ${f.message}`;

/** A finding's line, shorter than its message where the entry says so. */
const shownLine = ({ finding, shown = finding.message }: FindingEntry) =>
  glyphed({ ...finding, message: shown });

const fatalLine = ({
  indent = "  ",
  message,
}: Extract<LogEntry, { readonly kind: "fatal" }>): string =>
  `${indent}${markFor("error")} ${message}`;

/** What an entry puts on stdout in the human log. */
function wordsOf(e: LogEntry): readonly string[] {
  switch (e.kind) {
    case "text":
      return [e.text];
    case "note":
      return [`  ℹ ${e.message}`];
    case "finding":
      return [shownLine(e)];
    case "more":
      return [`  … and ${String(e.left.length)} more`];
    case "unchecked":
      return [glyphed(e.finding)];
    case "fatal":
      return [fatalLine(e)];
    case "together":
    case "refusal":
    case "reminder":
      return [];
  }
}

/** At a level, where there is something to show. */
const at = (
  level: Annotation["level"],
  shown: OnGitHub | undefined,
): readonly Annotation[] => (shown === undefined ? [] : [{ ...shown, level }]);

/** What GitHub shows of an entry, at the level the entry has. */
function annotationsOf(e: LogEntry): readonly Annotation[] {
  switch (e.kind) {
    case "finding":
      return at(e.finding.kind, e.github);
    case "note":
      return [e.github].filter(isNonNullish);
    case "more":
      return e.left.flatMap(annotationsOf);
    case "together":
      return at(worstOf(e.findings), {
        message: `${String(e.findings.length)} ${e.what}`,
      });
    case "fatal":
      return at("error", e.github);
    case "refusal":
      return at("error", { message: e.finding.message });
    case "reminder":
      return at("notice", { message: e.message });
    case "text":
    case "unchecked":
      return [];
  }
}

/** `error` where one of them is. */
const worstOf = (found: readonly Counted[]): "error" | "warning" =>
  found.some((f) => f.kind === "error") ? "error" : "warning";

/** The workflow command GitHub reads as an annotation. */
function annotationLine(a: Annotation): string {
  const at = [
    ...(a.file === undefined ? [] : [`file=${a.file}`]),
    ...(a.line === undefined ? [] : [`line=${String(a.line)}`]),
  ].join(",");
  const head = at === "" ? a.level : `${a.level} ${at}`;
  return `::${head}::${a.message}`;
}

/** The human log, with the annotations where GitHub Actions reads it. */
export const logLines = (
  log: readonly LogEntry[],
  { github }: { readonly github: boolean },
): readonly string[] =>
  log.flatMap((e) => [
    ...wordsOf(e),
    ...(github ? annotationsOf(e).map(annotationLine) : []),
  ]);

/** What goes to stderr, whatever the output format. */
export const refusalLines = (log: readonly LogEntry[]): readonly string[] =>
  log.flatMap((e) => (e.kind === "refusal" ? [glyphed(e.finding, "")] : []));

/** How many findings of one rule the run has, all kinds or one. */
export const countOf = <R extends string>(
  found: readonly PrintedFinding<R>[],
  rules: readonly R[],
  kinds: readonly FindingKind[] = ["error", "warning"],
): number =>
  found.filter((f) => rules.includes(f.rule) && kinds.includes(f.kind)).length;

/** Why `lint` ends: with the totals alone, so no check can be left out of it. */
export const lintExit = (
  t: Pick<FindingTotals, "errors" | "fatal">,
): typeof EXIT.ok | typeof EXIT.lintError =>
  t.errors > 0 || t.fatal > 0 ? EXIT.lintError : EXIT.ok;

/** The totals, folded from the findings — the only way they are computed. */
export function findingTotals(
  list: readonly PrintedFinding[],
  fatal: readonly FatalResult[] = [],
): FindingTotals {
  const sum = (kind: FindingKind): number =>
    list.filter((f) => f.kind === kind).length;
  const errors = sum("error");
  const warnings = sum("warning");
  return {
    findings: errors + warnings,
    errors,
    warnings,
    unchecked: sum("unchecked"),
    fatal: fatal.length,
  };
}

/**
 * The human log's last line. The unchecked and fatal buckets show only when
 * non-empty; every `✗` line is an error or a fatal result, so the two add up.
 */
export function summaryLine(totals: FindingTotals, exitCode: number): string {
  const unchecked =
    totals.unchecked > 0 ? `, ${String(totals.unchecked)} not checked` : "";
  const fatal = totals.fatal > 0 ? `, ${String(totals.fatal)} fatal` : "";
  return (
    `${String(totals.findings)} ${pluralizeLabel(totals.findings, "finding(s)")}: ` +
    `${String(totals.errors)} ${pluralizeLabel(totals.errors, "error(s)")}, ` +
    `${String(totals.warnings)} ${pluralizeLabel(totals.warnings, "warning(s)")}${unchecked}${fatal} (exit ${String(exitCode)})`
  );
}
