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
 * A line may stand for several findings (`3 surface(s) with no test`); it then
 * carries its `count`, and the totals add that.
 *
 * A FATAL result is not a finding and has no rule: the run could not trust its
 * input (a compiled file edited after compile, a path argument that does not
 * exist). It is never configurable and always exits 2, like a parse error in a
 * linter.
 */
import type { RepoPath } from "./core/frame.js";
import { EXIT } from "./core/exit-code.js";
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
  /** How many findings the line stands for; 1 unless it states a count. */
  readonly count: number;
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
 * A grouped line's items (one per file or surface, each graded by its own
 * `overrides` level), as one count per finding kind present. A group records one
 * finding per kind, so a mixed group is never promoted to its worst level.
 */
export function countsByKind(
  items: readonly { readonly sev: "error" | "warn" }[],
): readonly { readonly kind: "error" | "warning"; readonly count: number }[] {
  return (["error", "warn"] as const)
    .map((sev) => ({
      kind: kindOfSeverity(sev),
      count: items.filter((i) => i.sev === sev).length,
    }))
    .filter((g) => g.count > 0);
}

/**
 * An annotation GitHub shows on the pull request. `notice` is for what is
 * reported and never gates.
 *
 * `file` is a {@link RepoPath}, not a `string` (#281): GitHub resolves it
 * against the checked-out repository, so a path relative to a nested bundle, or
 * an absolute machine path, lands on a missing file or on the wrong one. Such a
 * path does not compile here; it goes through `core/frame.ts` first.
 */
export interface Annotation {
  readonly level: "error" | "warning" | "notice";
  readonly message: string;
  readonly file?: RepoPath;
  readonly line?: number;
}

/** What stands before a line's glyph; two spaces unless an entry says more. */
type Indent = { readonly indent?: string };

/**
 * One thing a check says, in the order the log prints it:
 * - `text`: words that count as nothing (a heading, a `✓`, an `ℹ`);
 * - `finding`: one finding, on a line of its own;
 * - `block`: several findings a report of its own shape shows together;
 * - `fatal`: the run cannot trust its input;
 * - `refusal`: a finding that stops what the user asked for, so it goes to
 *   stderr under every output format;
 * - `reminder`: a command to run, for `--summary`, `--json` and the annotations.
 */
export type LogEntry<R extends string = string> = {
  readonly annotations?: readonly Annotation[];
} & (
  | { readonly kind: "text"; readonly text: string }
  | (Indent & {
      readonly kind: "finding";
      readonly finding: PrintedFinding<R>;
      /** The line in the log, where that is shorter than the message. */
      readonly shown?: string;
    })
  | {
      readonly kind: "block";
      readonly text: string;
      readonly findings: readonly PrintedFinding<R>[];
    }
  | (Indent & { readonly kind: "fatal"; readonly message: string })
  | { readonly kind: "refusal"; readonly finding: PrintedFinding<R> }
  | { readonly kind: "reminder"; readonly message: string }
);

/** Words of the log that count as nothing. */
export const plain = (words: string): LogEntry<never> => ({
  kind: "text",
  text: words,
});

/** The findings of a run, in the order they were said. */
export const findingsIn = <R extends string>(
  log: readonly LogEntry<R>[],
): readonly PrintedFinding<R>[] =>
  log.flatMap((e) => {
    switch (e.kind) {
      case "finding":
      case "refusal":
        return [e.finding];
      case "block":
        return e.findings;
      case "text":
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

/** What an entry puts on stdout in the human log. */
function wordsOf(e: LogEntry): readonly string[] {
  switch (e.kind) {
    case "text":
    case "block":
      return [e.text];
    case "finding":
      return [
        glyphed(
          { ...e.finding, message: e.shown ?? e.finding.message },
          e.indent,
        ),
      ];
    case "fatal":
      return [`${e.indent ?? "  "}✗ ${e.message}`];
    case "refusal":
    case "reminder":
      return [];
  }
}

/** The workflow command GitHub reads as an annotation. */
export function annotationLine(a: Annotation): string {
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
    ...(github ? (e.annotations ?? []).map(annotationLine) : []),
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
  found
    .filter((f) => rules.includes(f.rule) && kinds.includes(f.kind))
    .reduce((n, f) => n + f.count, 0);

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
    list.filter((f) => f.kind === kind).reduce((n, f) => n + f.count, 0);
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
