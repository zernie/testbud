/**
 * What a report says about the SCAN beside its grade: whether there is anything
 * to grade, the notes that never cost a point, and the one health number with
 * its issue lines. The arithmetic of the grade is `./score-core.ts`, which may
 * not read a scan; everything here may, and none of it is ever summed.
 */
import { identity, sortBy, unique } from "remeda";

import type { GradedView, NotCounted, Scored } from "./core/apply-rules.js";
import type { AnyFinding } from "./core/rule.js";
import type { MergedSkill, ScanReport } from "./scan-report.js";
import type { ScanSkill } from "./scan.js";
import {
  deductionLine,
  headline,
  pluralizeLabel,
  reportDeductions,
  type ScoreAndGrade,
} from "./score-core.js";

/**
 * Agents that inherit every tool WITHOUT saying so. An agent compiled from a
 * spec that declares `purity: "dangerously-unrestricted"` (its opt-out accepted
 * under a verified stamp) declared the session's tools on purpose, so it is
 * not a missing contract.
 */
export function agentsWithoutContract(r: ScanReport): number {
  return r.agents.filter(
    (a) => a.tools === null && a.stamp?.optOut.kind !== "accepted",
  ).length;
}

/** One leaderboard row: a grade, or no grade and why. */
export type PluginScore = ScoreAndGrade & {
  readonly dir: string;
  readonly name: string;
  /** Human-readable deductions, worst first. */
  readonly issues: readonly string[];
  readonly report: ScanReport;
  /**
   * The rules that cost points and that the directory's own config leaves out.
   * The ranking counts them anyway: every directory is scored at the default
   * settings. Absent when its config leaves none out.
   */
  readonly notCountedThere?: readonly NotCounted[];
};

/**
 * Why a scan has no grade (#1098): nothing loads at all, or the harness loads
 * only LSP servers, which testbud checks none of. Tagged, so a renderer picks
 * its words by `kind` and never parses a sentence.
 */
export type NotScored =
  | {
      readonly kind: "no-surface";
      /** Other folders of the repository do have agent files. */
      readonly elsewhere?: true;
    }
  | { readonly kind: "lsp-only" }
  /**
   * Only an instruction file, and it declares nothing to check: a grade would
   * speak for rules, scripts and paths no check read (#1244).
   */
  | { readonly kind: "unverified-instructions" };

/**
 * A skill the model is offered with a description under 20 characters, or none.
 * It can still fire, so this is shown and never charged. One only a person
 * starts needs no description.
 */
export const hardToPick = (s: MergedSkill): boolean =>
  s.leftOut === null && !s.hasDescription && !s.userInvoked;

/**
 * A skill the Safety ring assesses: model-invocable (attacker content can steer
 * it) and the repo's own, not one an installed package ships (#752).
 */
export function gradedForSafety(
  s: Pick<ScanSkill, "userInvoked" | "installedFrom">,
): boolean {
  return !s.userInvoked && s.installedFrom === undefined;
}

/**
 * The Safety ring's line naming the skills it left to their packages, e.g.
 * `6 skills installed from packages, graded there: testbud`; none when no
 * skill came from a package. Shown, never scored.
 */
export function installedSkillsLine(r: ScanReport): readonly string[] {
  const from = r.skills.flatMap((s) =>
    s.installedFrom === undefined ? [] : [s.installedFrom],
  );
  if (from.length === 0) return [];
  const packages = sortBy(unique(from), identity()).join(", ");
  const noun = from.length === 1 ? "skill" : "skills";
  return [
    `${String(from.length)} ${noun} installed from packages, graded there: ${packages}`,
  ];
}

type TrifectaUnit = ScanReport["trifectaFindings"][number];

/** What one unit's finding is known by, on the scan and in the rule's result. */
const aboutKey = (at: {
  readonly path: string;
  readonly id?: string;
  readonly message: string;
}): string => JSON.stringify([at.path, at.id, at.message]);

const unitKey = ({ path, id, finding }: TrifectaUnit): string =>
  aboutKey({ path, id, message: finding.message });

/** Whether a finding is about a unit that can leak data. */
export const isTrifecta = (r: ScanReport, f: AnyFinding): boolean =>
  r.trifectaFindings.some((t) => unitKey(t) === aboutKey(f));

/** The id of the rule that reports those units on this run. */
export const trifectaRule = (r: ScanReport & Scored): string | undefined =>
  r.findings.find((res) => res.findings.some((f) => isTrifecta(r, f)))?.rule;

/**
 * The units the trifecta rule reports on this run, with what the scan knows of
 * each. A unit the config leaves out is not one of them, so no surface shows
 * what another says is off.
 */
export function reportedTrifecta(
  r: ScanReport & Scored,
): readonly TrifectaUnit[] {
  const said = new Set(r.findings.flatMap((res) => res.findings.map(aboutKey)));
  return r.trifectaFindings.filter((t) => said.has(unitKey(t)));
}

/** Those whose own file lets all three legs run with nobody asked. */
export const unaskedTrifecta = (
  r: ScanReport & Scored,
): readonly TrifectaUnit[] =>
  reportedTrifecta(r).filter((t) => t.finding.unasked);

/**
 * The skills that approve in advance a tool that reads private data, takes in
 * outside content or sends data out, but not all three: `Bash(gh:*)` can still
 * read a stranger's issue and post, so no report may call them safe.
 */
export const partlyApproved = (
  r: ScanReport & Scored,
): readonly TrifectaUnit[] =>
  reportedTrifecta(r).filter(
    ({ finding }) =>
      !finding.unasked && finding.fix.kind === "drop-pre-approval",
  );

/** Whether a finding about this file, or this entry of it, costs points. */
export const chargedAt = (
  r: Scored,
  at: { readonly path: string; readonly id?: string },
): boolean =>
  r.findings.some((res) =>
    res.findings.some(
      (f) => f.price !== undefined && f.path === at.path && f.id === at.id,
    ),
  );

/**
 * True when a report has no loadable plugin surface at all (the empty machine).
 *
 * 🔴 THE ONE PLACE the surface set is enumerated, and every scorer must ask it
 * rather than write the list again. `scoreReport` used to keep its own copy and
 * that copy had dropped the hand-written hook lines — so a plugin whose entire
 * contribution is hooks declared inline in `plugin.json` scored 0 / F with "no
 * loadable plugin surface" while the same report printed 2 hooks (#199). Measured on a
 * two-inline-hook fixture: this predicate said `false` and `scoreReport` said
 * `0`, against `auditScore`'s `100` — a 100-point disagreement between two
 * numbers documented to be equal.
 *
 * A hooks-only plugin is a legitimate shape, the same way a command-only or
 * MCP-only one is: a repo can ship gates and nothing else. Zero has to mean "no
 * surface of any kind", because it reads as "this plugin is broken" — a
 * different statement from "this plugin has no skills or subagents".
 *
 * An output style counts too: a repo can ship only a style, and "nothing to
 * audit" for it would hide the untested-output-style finding.
 *
 * Hooks count as LINES, from the hook inventory: a compiled line, a stale one
 * and a hand-written one are each a hook that runs, whether or not testbud can
 * read what it runs.
 *
 * LSP servers do NOT count: the harness loads them, but testbud checks nothing
 * in them, so a plugin of only LSP servers has nothing to grade. It is still
 * not "no loadable surface" — {@link notScoredOf} says which (#1098).
 */
export function isEmptyMachine(r: ScanReport): boolean {
  const surfaces =
    r.skills.length +
    r.agents.length +
    r.hookInventory.length +
    r.commands +
    (typeof r.outputStyles === "number" ? r.outputStyles : 0);
  return surfaces === 0 && !r.mcp;
}

/** Why an empty machine ({@link isEmptyMachine}) has no grade. */
export function notScoredOf(r: ScanReport): NotScored {
  return r.lsp ? { kind: "lsp-only" } : { kind: "no-surface" };
}

/** The one line a terminal prints for a {@link NotScored}. */
export function notScoredLine(n: NotScored): string {
  switch (n.kind) {
    case "no-surface":
      return n.elsewhere === true
        ? "no agent files at its root, so nothing to grade there"
        : "no loadable plugin surface";
    case "lsp-only":
      return "nothing testbud checks: LSP servers only";
    case "unverified-instructions":
      return "an instruction file alone, its references unverified";
  }
}

/**
 * The one health number of a run, and its issue lines: the largest count first,
 * then the notes that cost nothing. An empty machine is NOT SCORED, which is not
 * 0: a 0 rendered as F for a plugin the harness loads (an LSP-only one) and for
 * a directory with nothing in it alike (#1098).
 */
export function scoreReport(r: GradedView<ScanReport>): {
  readonly score: number | null;
  readonly issues: readonly string[];
} {
  if (isEmptyMachine(r))
    return { score: null, issues: [notScoredLine(notScoredOf(r))] };
  const rows = sortBy(reportDeductions(r), [(d) => d.count, "desc"]);
  return {
    score: headline(r).overall,
    issues: [...rows.map(deductionLine), ...advisoryIssues(r)],
  };
}

/** What a report shows and never charges: a hardening gap, not breakage. */
function advisoryIssues(r: ScanReport): readonly string[] {
  const notes: readonly (readonly [number, string])[] = [
    [
      agentsWithoutContract(r),
      "agent(s) inherit all tools (no contract) (advisory)",
    ],
    [r.untested, "untested surface(s) (advisory)"],
  ];
  return notes
    .filter(([n]) => n > 0)
    .map(([n, label]) => `${String(n)} ${pluralizeLabel(n, label)}`);
}
