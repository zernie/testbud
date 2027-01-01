/**
 * A FINDING: what one rule says about one file. The rules make them, and `lint`,
 * the grade, the recommendations and every report read them. Beside it, the rest
 * of what a rule may {@link Answer}.
 */
import type { NonEmpty } from "./harness-evidence.js";
import type { Held } from "./held.js";

/**
 * What one finding says, as every surface prints it — `lint`'s line, `audit`'s terminal
 * block, the `AuditReport` JSON and the HTML report all read this one shape, so
 * they cannot drift on what a finding says. It names the harnesses it is true
 * for: a repository two harnesses read is one report, and a finding can hold for
 * one of them only.
 */
export interface Said {
  /**
   * `finding` — what the rule reports (`✗`/`⚠`, counted at the rule's
   * severity); `note` — informational, never counted, so it never fails CI.
   */
  readonly kind: "finding" | "note";
  /** The ONE file to fix, relative to the scanned directory. */
  readonly path: string;
  /** 1-based line in that file, when the rule knows it. */
  readonly line?: number;
  /** Which entry of `path`, when one file holds several. */
  readonly id?: string;
  /** Other files that explain it: the second skill of a pair, the config behind a script. */
  readonly related?: readonly FindingPlace[];
  /** The surface the finding is about (a skill's name). */
  readonly subject: string;
  /** What is wrong and, for a note, how to cure it — one sentence. */
  readonly message: string;
  /** What the findings of ONE mistake share, for a price that counts mistakes. */
  readonly mistake?: string;
  /**
   * The unit inherits the problem from the session it runs in. `lint` says all of a rule's such findings in one line
   * ({@link RuleSpec.inherited}): the risk is the session's (#539).
   */
  readonly inherited?: true;
  /** The fix `audit` and `optimize` recommend; absent when they recommend none. */
  readonly fix?: FindingFix;
  /** The finding and its edit in a few words, for the first screen. */
  readonly brief?: { readonly problem: string; readonly edit: string | null };
}

/**
 * `T`, with the harnesses it holds for when the rule knows better than the run:
 * absent, it holds for each harness that loads the file.
 */
type MaybeHeld<T> = T & { readonly harnesses?: NonEmpty<string> };

/** What a rule may not write: its table says it, and core puts it there. */
export interface NoWeight {
  readonly price?: never;
  readonly advisory?: never;
  readonly ceiling?: never;
}

/**
 * A finding as a rule returns it. `K` is the kinds of the rule's table
 * ({@link RuleSpec.weights}); a free rule's finding names none, and `Finding<string>` is one of any rule.
 */
export type Finding<K extends string = never> = MaybeHeld<
  Said &
    NoWeight &
    ([K] extends [never]
      ? { readonly weighedAs?: never }
      : string extends K
        ? { readonly weighedAs?: string }
        : { readonly weighedAs: K })
>;

/**
 * What a rule says that is about no one file: the repository's weight, a share
 * of it. Graded by the rule's own severity; no `overrides` entry reaches it.
 */
export interface RepositoryFinding {
  readonly kind: "repository";
  readonly message: string;
  /** The harnesses it holds for; absent when it holds for every one of the run. */
  readonly harnesses?: NonEmpty<string>;
}

/** A reference the run could not check: no pass and no failure, its own total. */
export interface NotChecked {
  readonly kind: "not-checked";
  readonly path: string;
  readonly line?: number;
  /** What was not checked and why. */
  readonly message: string;
}

/**
 * A line of the log that is no finding, so no exit code and no total sees it:
 * - `n/a`: the rule does not apply here, and says why;
 * - `holds`: what was checked and is fine (`✓`);
 * - `info`: what the reader should know of what was checked (`ℹ`);
 * - `plain`: words with no mark, as a heading inside the rule's own section;
 * - `reminder`: a command to run, which `--summary` and `--json` carry too.
 */
export interface Remark {
  readonly kind: "n/a" | "holds" | "info" | "plain" | "reminder";
  readonly message: string;
  /** Said only where the answer keeps a finding once the config is applied. */
  readonly beside?: "findings";
}

/**
 * All a rule can say, as data. An empty list: it looked and found nothing. What
 * it could not look at is an item of its own, so it never reads as a pass.
 */
export type Answer<K extends string = never> = readonly (
  | Finding<K>
  | RepositoryFinding
  | NotChecked
  | Remark
)[];

/** A finding of any rule with its weight, as `lint`, the grade and the reports read it. */
export type AnyFinding = Held<
  Said & {
    /** What it costs the grade: a key of the price table. Absent: nothing. */
    readonly price?: string;
    /**
     * A recommendation, or a thing that still works: shown with `⚠` and never
     * counted as a structural issue. A finding that is a defect and costs nothing
     * is not one: no price says it is free, this says it is not broken.
     */
    readonly advisory?: true;
    /**
     * The most `lint` may make of it, whatever the rule's severity: it is not
     * certain that something is broken.
     */
    readonly ceiling?: "warn";
  }
>;

/** A file, and which entry of it. */
export interface FindingPlace {
  readonly path: string;
  readonly id?: string;
}

/** A recommended fix. */
export interface FindingFix {
  /** What to fix: a skill, a subagent, a hook event, a script. */
  readonly surface: string;
  /** Why, in words that stand without the finding's file. */
  readonly cause: string;
  readonly edit: string;
  /** `likely`: a certain dead end; `possible`: it may be fine where it runs. */
  readonly confidence: "likely" | "possible";
}

/**
 * What the finding is about, unless its sentence already quotes it or it is the
 * name of the file, which every line opens with: `[]` or the subject alone. Only
 * a quoted name counts: a skill called `a` is in every sentence.
 */
export function unsaidSubject(
  { subject, path }: Pick<AnyFinding, "subject" | "path">,
  sentence: string,
): readonly string[] {
  const isQuoted = ['"', "`"].some((q) =>
    sentence.includes(`${q}${subject}${q}`),
  );
  const isTheFile = `/${path}`.endsWith(`/${subject}`);
  return isQuoted || isTheFile ? [] : [subject];
}

/** Where a finding stands, as `path:line`. */
const placeText = (at: {
  readonly path: string;
  readonly line?: number;
}): string =>
  at.line === undefined ? at.path : `${at.path}:${String(at.line)}`;

/** Whether the sentence opens with its own file (`docs/CLAUDE.md is long`). */
const opensWith = (sentence: string, path: string): boolean =>
  [`${path}: `, `${path} `].some((open) => sentence.startsWith(open));

/** `path:line: sentence`, or the sentence alone where it says its file first. */
export const atPlace = (
  at: { readonly path: string; readonly line?: number },
  sentence: string,
): string =>
  opensWith(sentence, at.path) ? sentence : `${placeText(at)}: ${sentence}`;

/** `subject: message`, or the message alone when it quotes the subject. */
export const findingText = (f: AnyFinding): string =>
  [...unsaidSubject(f, f.message), f.message].join(": ");
