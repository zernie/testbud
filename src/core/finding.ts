/**
 * A FINDING: what one rule says about one file. The rules make them, and `lint`,
 * the grade, the recommendations and every report read them.
 */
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
export type Finding<K extends string = never> = Held<
  Said &
    NoWeight &
    ([K] extends [never]
      ? { readonly weighedAs?: never }
      : string extends K
        ? { readonly weighedAs?: string }
        : { readonly weighedAs: K })
>;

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

/** `subject: message`, or the message alone when it quotes the subject. */
export const findingText = (f: AnyFinding): string =>
  [...unsaidSubject(f, f.message), f.message].join(": ");
