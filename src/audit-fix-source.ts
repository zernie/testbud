/**
 * Where a "Fix first" slot comes from, and what that lets it name besides its
 * words: the file and line of its finding, when the finding carries them, and
 * the rule that found it. A place comes from the finding itself, never from a
 * layout's guess; a rule id comes from the rule set the composition root
 * hands in (`RuleSpec.detector`) or from a rule module's own result, never
 * from a row id. A slot read from a row's label names neither.
 *
 * The two rows whose findings carry a place are built here, words included:
 * a hook matcher that does not fire (at its registration, `ScanReport`
 * `hookMatcherFindings`) and an instruction import that loads nothing (at the
 * line its rule module reports).
 *
 * Pure: the scan and the rule set in, slot bodies out.
 */
import { only } from "remeda";
import type { Brief } from "./audit-fix-brief.js";
import type { GradedView, RuleResult } from "./core/apply-rules.js";
import {
  isScoredImport,
  type UnresolvedImport,
} from "./core/instruction-imports.js";
import type { SourceLocation } from "./core/matcher-location.js";
import type { RuleSpec } from "./core/rule.js";
import type { ScanHookMatcherFinding, ScanReport } from "./scan.js";

/** Which rule found a slot's finding, so a reader can open `docs/rules/<id>.md`. */
export type RuleOwner =
  | { readonly kind: "rule"; readonly id: string }
  /** No rule in the set names the row's detector, or the row names none. */
  | { readonly kind: "none" }
  /** Several rules share the row's detector, so naming one would be a guess. */
  | { readonly kind: "shared"; readonly ids: readonly string[] };

/** What a slot was read from, and so what it can name besides its words. */
export type SlotSource =
  /** Words alone: a row's label (it has no finding to ask) or a note. */
  | { readonly kind: "words" }
  /** A finding: where it is written when its kind carries a place, and the rule that owns it. */
  | {
      readonly kind: "finding";
      readonly at: SourceLocation | null;
      readonly rule: RuleOwner;
    };

/**
 * What a slot says: the problem, the edit when one is known, the units it
 * names, the `brief` the first screen prints (`audit-fix-brief.ts`): the same
 * fix in plain words, or the same text when there is nothing shorter, and
 * where it comes from.
 */
export interface SlotBody {
  readonly problem: string;
  readonly edit: string | null;
  readonly names: readonly string[];
  readonly brief: Brief;
  readonly source: SlotSource;
}

/** A finding's source: its place, when its kind carries one, and its rule. */
export const fromFinding = (
  at: SourceLocation | null,
  rule: RuleOwner,
): SlotSource => ({ kind: "finding", at, rule });

/** The scan Fix first reads: the graded view, and what each graded rule module found. */
export type FixScan = GradedView<ScanReport> & {
  readonly findings: readonly RuleResult[];
};

/** The rule set as Fix first asks it: which rule a detector belongs to. */
export type RuleIds = readonly Pick<RuleSpec, "id" | "detector">[];

/** The rule whose detector this is: one, none, or several sharing it. */
export function ruleOf(rules: RuleIds, detector: string): RuleOwner {
  const ids = rules.filter((r) => r.detector === detector).map((r) => r.id);
  const one = only(ids);
  if (one !== undefined) return { kind: "rule", id: one };
  return ids.length === 0 ? { kind: "none" } : { kind: "shared", ids };
}

/** The fields of a matcher finding its words are built from. */
type MatcherSaid = Pick<
  ScanHookMatcherFinding,
  "kind" | "matcher" | "suggestion"
>;

/** `use "X"` when the finding names a fix. */
const useSuggested = (f: MatcherSaid): string | null =>
  f.suggestion === undefined ? null : `use "${f.suggestion}"`;

/** `A hook never fires: matcher "X" <why>`. */
const dead = (f: MatcherSaid, why: string): string =>
  `A hook never fires: matcher "${f.matcher}" ${why}`;

/**
 * Each matcher kind's words; null keeps the full message. A kind without an
 * entry fails `tsc`, so a new kind cannot reach the first screen unsaid.
 */
const MATCHER_SAYS: {
  readonly [K in MatcherSaid["kind"]]: (
    f: MatcherSaid,
  ) => Omit<Brief, "names"> | null;
} = {
  "tool-typo": (f) => ({
    problem: dead(f, "matches no tool"),
    edit: useSuggested(f),
  }),
  "invalid-regex": (f) => ({
    problem: dead(f, "is not a valid pattern"),
    edit: null,
  }),
  "permission-syntax": (f) => ({
    problem: `A hook matcher is a permission rule: "${f.matcher}" selects no such call`,
    edit: f.suggestion === undefined ? null : useSuggested(f),
  }),
  "no-tool-name": (f) => ({
    problem: `A hook matcher, or a part of it, can match no tool: "${f.matcher}"`,
    edit: f.suggestion === undefined ? null : useSuggested(f),
  }),
  // With no server to suggest, its message spells the agent's own form out.
  "mcp-form": (f) =>
    f.suggestion === undefined
      ? null
      : { problem: dead(f, "matches no MCP tool"), edit: useSuggested(f) },
  "mcp-narrow": (f) => ({
    problem: `A hook skips some MCP tools: matcher "${f.matcher}" is too narrow`,
    edit: useSuggested(f),
  }),
  "mcp-undeclared": (f) => ({
    problem: dead(f, "names an MCP server the plugin does not declare"),
    edit: null,
  }),
  // Its message names the event the hook belongs on: nothing shorter says that.
  "not-a-source": () => null,
};

/**
 * A hook matcher that does not fire as written, as the first screen says it.
 * Null when only the full message says the fix, so the caller keeps it.
 */
export function hookMatcherBrief(f: MatcherSaid): Brief | null {
  const said = MATCHER_SAYS[f.kind](f);
  return said === null ? null : { ...said, names: [] };
}

/** What an import is instead of a file, said after its token. */
function importSays(issue: UnresolvedImport): Omit<Brief, "names"> {
  const { from, token } = issue;
  switch (issue.resolution.kind) {
    case "missing":
      return {
        problem: `${from} imports a file that is not there: ${token}`,
        edit: null,
      };
    case "case-mismatch":
      return {
        problem: `${from} imports ${token} in the wrong letter case`,
        edit: `spell it as the file is: ${issue.resolution.actual}`,
      };
    case "not-a-file":
      return {
        problem: `${from} imports ${token}, which is ${issue.resolution.is === "dir" ? "a directory" : "not a readable file"}`,
        edit: null,
      };
  }
}

/** An instruction import that loads nothing, as the first screen says it. */
export function importBrief(issue: UnresolvedImport): Brief {
  return { ...importSays(issue), names: [] };
}

/** Each hook matcher that does not fire as written, at its registration. */
export function matcherBodies(
  r: GradedView<ScanReport>,
  rule: RuleOwner,
): readonly SlotBody[] {
  return r.hookMatcherFindings.map((f) => {
    const body = { problem: f.message, edit: null, names: [] };
    return {
      ...body,
      brief: hookMatcherBrief(f) ?? body,
      source: fromFinding(f.at, rule),
    };
  });
}

/**
 * Each import the grade charges (`isScoredImport`) that the rule module also
 * reports, at the file and line its finding names. An import charged and not
 * reported (written in a committed file this copy does not load) has no
 * finding to name, so it gets no slot of its own; an import reported and not
 * charged (in one machine's file) is never named under the row.
 */
export function importBodies(r: FixScan, rule: RuleOwner): readonly SlotBody[] {
  const found = r.findings
    .filter((res) => rule.kind === "rule" && res.rule === rule.id)
    .flatMap((res) => res.findings.map((f) => ({ id: res.rule, f })));
  return r.instructionImportIssues.filter(isScoredImport).flatMap((issue) =>
    found
      .filter(
        ({ f }) =>
          f.path === issue.from &&
          f.line === issue.line &&
          f.subject === issue.token,
      )
      .slice(0, 1)
      .map(({ id, f }) => ({
        problem: `${f.path} ${f.message}`,
        edit: null,
        names: [],
        brief: importBrief(issue),
        source: fromFinding(
          { path: issue.from, line: { kind: "line", line: issue.line } },
          { kind: "rule", id },
        ),
      })),
  );
}
