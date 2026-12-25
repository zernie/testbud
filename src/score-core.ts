/**
 * Structural-health SCORING core — extracted as a NODE-FREE leaf.
 *
 * The scoring functions (`scoreReport`/`reportDeductions`/`computeIntegrityScore`/
 * `gradeFor` + the penalty weights) are pure: they take a {@link ScanReport} and
 * return numbers/labels, touching no filesystem. They lived in `leaderboard.ts`,
 * but that module ALSO holds the node-only `rankPlugins`/`pluginLabel` (which call
 * `scanPlugin` + `node:fs`), so importing ANY symbol from it eagerly pulled the
 * whole `scan.ts` → `@ast-grep/napi` (a native binary) + `node:fs` chain into the
 * graph — tainting `buildAuditReport` and blocking the in-browser audit engine
 * (`scanFiles` is node-free, but the report BUILDER re-tainted it via
 * audit-score/optimize/audit-verdict → leaderboard → scan).
 *
 * Splitting the pure core out here — exactly like `core/ncd.ts` was extracted from
 * `proofs.ts` to keep `node:crypto` out of the browser graph — lets the report
 * builder import scoring WITHOUT the node-only leaderboard code. `leaderboard.ts`
 * re-exports these for its own consumers (rankPlugins/formatters), so nothing that
 * imported them from `./leaderboard.js` breaks. The `ScanReport` import is
 * TYPE-ONLY (elided at build), so no runtime `scan.ts` dependency enters this leaf.
 * See src/scan-files.ts (BROWSER_ROOT) and research/report-view-and-browser-demo.md.
 */
import { identity, map, sortBy, unique } from "remeda";
import type { ScanReport, ScanSkill } from "./scan.js";
import type { HarnessReading } from "./scan-report.js";
import { isScoredImport } from "./core/instruction-imports.js";
import { allowedToolTypos } from "./core/skill-allowed-tools.js";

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

export type PluginScore = PluginScoreBase & ScoreAndGrade;

/** What every leaderboard row carries, scored or not. */
interface PluginScoreBase {
  readonly dir: string;
  readonly name: string;
  /** Human-readable deductions, worst first. */
  readonly issues: readonly string[];
  readonly report: ScanReport;
}

/**
 * A 0–100 structural-health score (100 = no structural issues found) with its
 * letter, or neither: nothing testbud checks is not scored, never 0 (#1098).
 * One union, so a score without a grade does not type-check.
 */
export type ScoreAndGrade =
  | { readonly score: number; readonly grade: Grade }
  | { readonly score: null; readonly grade: null };

/** The score with its letter, or the pair of nulls. */
export function withGrade(score: number | null): ScoreAndGrade {
  return score === null
    ? { score: null, grade: null }
    : { score, grade: gradeFor(score) };
}

/**
 * Why a scan has no grade (#1098): nothing loads at all, or the harness loads
 * only LSP servers, which testbud checks none of. Tagged, so a renderer picks
 * its words by `kind` and never parses a sentence.
 */
export type NotScored =
  | { readonly kind: "no-surface" }
  | { readonly kind: "lsp-only" }
  /**
   * Only an instruction file, and it declares nothing to check: a grade would
   * speak for rules, scripts and paths no check read (#1244).
   */
  | { readonly kind: "unverified-instructions" };

// Penalty weights — broken-at-runtime costs most, footguns less, nudges least.
// Exported so the category view (audit-score.ts) reuses the SAME weights and the
// two surfaces can never drift on a per-item cost.
export const W_MISSING_HOOK = 15; // a hook script that doesn't exist → never runs
export const W_NO_DESCRIPTION = 10; // a skill with no usable description → can't trigger
export const W_DANGLING_REF = 8; // a referenced intra-plugin file that's missing → broken path
export const W_OVERLAP = 8; // a description collision → the wrong skill fires
export const W_NO_CONTRACT = 5; // generic small-footgun weight (disallowedTools typo, invalid model/color)
export const W_TRIFECTA = 10; // per-unit cost of a lethal-trifecta unit (all three legs, explicit OR inherited) → a prompt-injection exfil path. HALF the old 20: a DING, not a fail — a trifecta is a real risk worth surfacing in the grade, but official plugins ship the pattern by design, so it dents the score (e.g. feature-dev's 3-of-3 hard units → −30 → C) without a catastrophic F.
/**
 * CAP on the TOTAL lethal-trifecta penalty, charged against the SHARE of the
 * model-invocable surface that holds the trifecta (see {@link trifectaExposure}).
 * A pure per-unit count saturates the clamp on any sizeable harness — which is
 * how the old model reported a HARDENED harness as strictly worse than its
 * unhardened self. Same value as the `feature-dev` anchor (3-of-3 units → −30),
 * so a fully-exposed harness still lands on a C-band ding, never an automatic F.
 */
export const W_TRIFECTA_MAX = 30;
/**
 * CAP on what ONE finding class may cost, however many copies it has (#1100).
 * Without it the score is linear in the count, so one repeated root cause floors
 * a repo: 80 subagents listing the same retired tool charged 80 × 8 = −640 and
 * read as Structure 0 — the same verdict as a harness where nothing works. N
 * copies of one cause are one fact about the repo, so they cost about what one
 * class of breakage costs. Same value as {@link W_TRIFECTA_MAX}, the cap the
 * trifecta class already had, so every class saturates at the same point. Per
 * class, never global: two independent breakages still add up.
 */
export const W_CLASS_MAX = 30;
/**
 * The plain words for what a lethal-trifecta unit can do, shared by both
 * trifecta rows so they name the same three capabilities the same way.
 */
const CAN_LEAK = "read private data, take in outside content and send data out";

/**
 * The one canonical finding string for a HARD lethal-trifecta unit: one whose
 * OWN tool list grants all three — shared by the Safety category card
 * (audit-score) AND the verdict sentence / overall deduction (reportDeductions
 * here), so the copy can't drift between surfaces (one-detector-no-drift).
 *
 * It names its CAUSE, the unit's own tool list, because the session row below
 * counts OTHER units of the same detector: a report printing "6 … with every
 * session tool" beside "2 of 15 … can do all three" read as two counts of one
 * thing that disagree, when the two are disjoint (6 + 2 = 8 of 15). The jargon
 * name is kept only as a parenthetical, after the plain words. The `(s)`
 * placeholder is resolved by the caller's pluralizer against the count.
 */
export const TRIFECTA_LABEL = `skill(s) or subagent(s) whose own tool list lets them ${CAN_LEAK}, so a prompt injection could leak your secrets`;
/**
 * The label for the units that hold the trifecta only through what the session
 * hands them — no tool list (`cause: "session"`, #392) or a list that closes no
 * leg (`cause: "fence"`) — one cause, so one deduction however many units hold
 * it. Worded to be true of both causes: a fenced unit does not get EVERY session
 * tool, only enough of them. Shared by the overall deduction and the Safety ring.
 */
export const SESSION_TRIFECTA_LABEL = `skill(s) or subagent(s) whose tools from the session still let them ${CAN_LEAK}`;

/** What the trifecta does, in one sentence, with its jargon name last. */
const LEAK_CONSEQUENCE =
  'so a prompt injection could leak your secrets (the "lethal trifecta")';

/** The trifecta rows' text: the full label, and a short one for a headline with the line under it. */
const TRIFECTA_TEXT = {
  label: TRIFECTA_LABEL,
  short: "skill(s) or subagent(s) whose own tools can leak data",
  explain: `Their own tool lists let them ${CAN_LEAK}, ${LEAK_CONSEQUENCE}.`,
} as const;
const SESSION_TRIFECTA_TEXT = {
  label: SESSION_TRIFECTA_LABEL,
  short: "skill(s) or subagent(s) that keep enough session tools to leak data",
  explain: `The tools the session hands them, minus any they deny, let them ${CAN_LEAK}, ${LEAK_CONSEQUENCE}.`,
} as const;

/**
 * The unresolved-instruction-import deduction — ONE row, which the overall and
 * the Truthfulness ring both spread, so their weight and label cannot drift.
 *
 * 🔴 IT COUNTS THE COMMITTED VIEW ITSELF (`isScoredImport`), and that is the
 * boundary, not a convenience. A scan reaches scoring by more than one road —
 * a single-target audit goes through `applyRules`, which already narrows the
 * field, but a leaderboard ranks a raw `scanPlugin` result — and an import seen
 * only in this machine's view (`CLAUDE.local.md`) must not cost points on any
 * of them. Filtering here makes that true for every caller, present or future.
 */
export function importDeduction(r: ScanReport): Deduction {
  return {
    id: "import",
    caps: false,
    detector: "unresolvedImports",
    n: r.instructionImportIssues.filter(isScoredImport).length,
    weight: W_DANGLING_REF,
    label:
      "instruction import(s) naming a file that is not there (missing, or wrong letter case)",
  };
}

// Two things are advisory, NOT graded penalties (shown, never scored — see scoreReport):
//   - untested surfaces — a hardening gap, not breakage.
//   - an agent that inherits all tools (no `tools:` line) — see ringDeductions for why.
// NB: an inherits-all TRIFECTA finding (severity "advisory") IS graded — see
// trifectaExposure. Only the tool-CONTRACT nudge above stays ungraded.

/** Map a 0–100 structural-health score to its letter grade (A ≥90 … F <60). */
/** A letter grade. */
export type Grade = "A" | "B" | "C" | "D" | "F";

export function gradeFor(score: number): Grade {
  if (score >= 90) return "A";
  if (score >= 80) return "B";
  if (score >= 70) return "C";
  if (score >= 60) return "D";
  return "F";
}

/**
 * The health score a report may NOT exceed while it carries a CONFIDENT BREAKAGE
 * — one point below the healthy band, so a definitively-broken harness can never
 * render as `●` / grade `A`.
 *
 * WHY a cap and not a heavier weight: the score is a SUM of deductions, so one
 * real breakage among many clean surfaces is diluted by its siblings. MEASURED
 * 2026-08-28 on a fixture (10 distinct-description skills + one agent naming a
 * never-available tool): Structure scored **92 with a `●` green dot** while
 * carrying a dead tool contract, and the grade was driven instead by the
 * lethal-trifecta pattern that {@link W_TRIFECTA} deliberately calls a ding and
 * not a fail. A weight big enough to fix that would cry wolf on a large clean
 * plugin; a cap fixes the reading without touching the arithmetic.
 *
 * The same defect, with higher stakes, is documented in an external 517-skill
 * catalog run of a different scanner: its weighted aggregate returned MEDIUM for
 * a skill carrying THREE HIGH findings, so gating on the aggregate would have
 * admitted exactly the skill the gate existed to stop. That team's conclusion —
 * judge by the worst finding, not the aggregate — is what this encodes.
 */
export const CONFIDENT_BREAKAGE_CAP = 89;

/** The four rings the headline is the sum of; Tested and Evaluated are advisory. */
export type GradedRingKey =
  | "Truthfulness"
  | "Triggering"
  | "Structure"
  | "Safety";

/** The graded rings, in the order the breakdown and the grade line print them. */
export const GRADED_RINGS: readonly GradedRingKey[] = [
  "Truthfulness",
  "Triggering",
  "Structure",
  "Safety",
];

/** The two rings shown and never summed into the headline. */
export type AdvisoryRingKey = "Tested" | "Evaluated";

/** The name a person reads for a group of graded rings. */
export type PrintedGradedLabel = "Integrity" | "Safety";

/** The name a person reads for each printed ring, the advisory one included. */
export type PrintedRingLabel = PrintedGradedLabel | "Tests & evals";

/**
 * One ring as a person reads it: a plain name over the rings it groups. The
 * JSON keeps the six ring keys; only what a person reads is grouped.
 */
export type PrintedRing =
  | {
      readonly label: PrintedGradedLabel;
      readonly keys: readonly GradedRingKey[];
      readonly advisory: false;
    }
  | {
      readonly label: "Tests & evals";
      readonly keys: readonly AdvisoryRingKey[];
      readonly advisory: true;
    };

/**
 * The graded rings as a person reads them, in print order. "Integrity" holds
 * Truthfulness, Structure and Triggering: a missing hook script, a tool name
 * that is never available and a skill whose description cannot route are one
 * fact to a reader, "something you named does not work as named". Safety is
 * its own line, the last graded one. Every human surface (terminal, grade line, PR comment,
 * badges, HTML report, site) reads this; `packages/report-view` keeps a JSON
 * mirror that `score-core.test.ts` holds equal to it.
 */
export const PRINTED_GRADED_RINGS: readonly Extract<
  PrintedRing,
  { readonly advisory: false }
>[] = [
  {
    label: "Integrity",
    keys: ["Truthfulness", "Structure", "Triggering"],
    advisory: false,
  },
  { label: "Safety", keys: ["Safety"], advisory: false },
];

/** The advisory rings as a person reads them: one "Tests & evals" line, never graded. */
export const PRINTED_COVERAGE: Extract<
  PrintedRing,
  { readonly advisory: true }
> = { label: "Tests & evals", keys: ["Tested", "Evaluated"], advisory: true };

/**
 * The printed name of the graded ring that holds `key`: what a renderer or a
 * test names when it means one ring, instead of spelling the name again.
 */
export function printedLabelOf(key: GradedRingKey): PrintedGradedLabel {
  const holder = PRINTED_GRADED_RINGS.find((p) => p.keys.includes(key));
  if (holder === undefined) throw new Error(`no printed ring holds ${key}`);
  return holder.label;
}

/** Every printed ring, in print order: the graded ones, then Tests & evals. */
export const PRINTED_RINGS: readonly PrintedRing[] = [
  ...PRINTED_GRADED_RINGS,
  PRINTED_COVERAGE,
];

/** Every graded deduction, by name: the key of {@link HEADLINE_RANK}. */
export type DeductionId =
  | "trifecta-unit"
  | "trifecta-session"
  | "missing-hook"
  | "hook-event"
  | "import"
  | "skill-ref"
  | "no-description"
  | "overlap"
  | "dead-tool"
  | "disallowed-typo"
  | "allowed-tools-typo"
  | "frontmatter"
  | "frontmatter-value"
  | "mcp-server"
  | "mcp-hook"
  | "fence"
  | "plugin-layout"
  | "unclaimed"
  | "hook-block"
  | "dead-matcher";

/** One deduction: a count, its per-item weight, and the label if non-zero. */
export interface Deduction {
  readonly id: DeductionId;
  readonly n: number;
  readonly weight: number;
  readonly label: string;
  /**
   * TOTAL penalty for this deduction, overriding the default `n × weight`. Only
   * used where the cost is not linear in the count — today that's the trifecta
   * exposure penalty, which is capped against the share of the surface affected
   * (see {@link trifectaExposure}). `n` still drives the human-readable label.
   */
  readonly points?: number;
  /** The surface `n` is out of (`2 of 15 units`), printed by {@link deductionLine}. */
  readonly outOf?: number;
  /** A shorter `label` for a one-line headline; `explain` then says the rest. */
  readonly short?: string;
  /** The sentence a headline built from `short` leaves out. */
  readonly explain?: string;
  /**
   * The finding means a surface is definitively DEAD — it will silently not
   * run, not resolve, or not register — so it caps the HEADLINE at
   * {@link CONFIDENT_BREAKAGE_CAP} and marks its ring `deadSurface`.
   *
   * Set on purpose, never derived from "severity". Two properties decide it,
   * and both must hold: the finding is DECIDABLE from the artifact plus the
   * world (the `structural-closed` / `external-decidable` buckets of the
   * lint-rule-calibration rule), and its consequence is BREAKAGE rather than
   * exposure. So the heuristic rows stay out by construction — a
   * lethal-trifecta unit and a description overlap are real signals but are a
   * capability PATTERN and a calibrated PROXY, and capping on either is how a
   * gate earns the reputation that gets it switched off. A surface dir no
   * harness reads stays out too: it may be a sync tool's source directory, read
   * by nothing on purpose. Setting it is a deliberate act: it makes a finding
   * grade-capping for every consumer, so it belongs only to a check whose
   * false-positive rate is already known to be ~0.
   */
  readonly caps: boolean;
  /**
   * The core detector whose findings this row counts, named as a rule names
   * its own (`RuleSpec.detector`): a report asks the rule set which rule that
   * is, so it can print the rule's id without spelling it. Left off a row that
   * counts more than one detector's findings, or none the report itemises.
   */
  readonly detector?: string;
}

/**
 * Whether a skill naming a sibling skill that does not exist is GRADED. Off
 * until the detector's precision is measured (the measured-before-it-counts
 * rule): until then the Truthfulness ring shows it as an advisory line and
 * nothing charges it. THE one switch — flipping it moves the row into the
 * Truthfulness ring, the headline and the verdict at once.
 * TODO(#1106): flip it back on once the false positives there are fixed and the
 * precision is measured.
 */
export const SKILL_REFS_GRADED: boolean = false;

/** The skill-ref row: a reference that resolves to nothing. */
export function skillRefDeduction(r: ScanReport): Deduction {
  return {
    id: "skill-ref",
    caps: false,
    n: r.skillRefIssues?.length ?? 0,
    weight: W_DANGLING_REF,
    // Worded as a possibility: the detector is a near-miss match on any
    // backticked kebab token, and on a 51-repo scan the hits opened were an
    // agent, a feature, a file and a namespace — never a typo (#1106).
    label:
      "backticked name(s) one or two letters from a sibling skill (check each is not a typo)",
  };
}

const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
const distinct = (xs: readonly string[]): number => new Set(xs).size;

/** The Truthfulness rows: references that resolve to nothing. */
function truthfulnessRows(r: ScanReport): readonly Deduction[] {
  return [
    ...(SKILL_REFS_GRADED ? [skillRefDeduction(r)] : []),
    importDeduction(r),
    {
      id: "missing-hook",
      caps: true,
      n: r.hooks.filter((h) => h.status === "missing").length,
      weight: W_MISSING_HOOK,
      label: "hook script(s) missing (never run)",
    },
  ];
}

/** The Triggering rows: what stops the right skill from firing. */
function triggeringRows(r: ScanReport): readonly Deduction[] {
  return [
    {
      id: "no-description",
      caps: false,
      n: r.skills.filter((s) => !s.hasDescription).length,
      weight: W_NO_DESCRIPTION,
      label: "skill(s) with no usable description (can't trigger)",
    },
    {
      id: "overlap",
      caps: false,
      n: r.descriptionOverlaps.length,
      weight: W_OVERLAP,
      label: "near-identical skill description(s) (wrong one fires)",
    },
  ];
}

/** The Structure rows that are about a subagent's or skill's tool contract. */
function contractRows(r: ScanReport): readonly Deduction[] {
  return [
    {
      // Counted by ROOT CAUSE, not by listing (#1100): one wrong name copied
      // into 80 agents is one mistake, fixed once.
      id: "dead-tool",
      caps: true,
      n: distinct(r.agents.flatMap((a) => a.toolIssues.map((i) => i.tool))),
      weight: W_DANGLING_REF,
      label: "unavailable agent tool name(s) (typo / never-available)",
    },

    {
      id: "hook-event",
      caps: true,
      n: r.hookEventIssues.length,
      weight: W_MISSING_HOOK,
      label: "hook(s) on an unknown event (never fire)",
    },
    {
      id: "mcp-server",
      caps: true,
      n: r.mcpIssues.length,
      weight: W_DANGLING_REF,
      label:
        "MCP config problem(s): a server with no command/url, or a file that does not parse",
    },
    {
      id: "mcp-hook",
      caps: true,
      n: r.mcpHookIssues.length,
      weight: W_DANGLING_REF,
      label: "mcp_tool hook(s) incomplete / undeclared server",
    },
    {
      id: "frontmatter",
      caps: true,
      n: r.frontmatterIssues.length,
      weight: W_NO_DESCRIPTION,
      label: "surface(s) missing required frontmatter",
    },
    {
      // A typo'd model/color and the two typo rows below are footguns, not a
      // dead surface: the unit still runs, so they never cap.
      id: "frontmatter-value",
      caps: false,
      n: r.frontmatterValueIssues.length,
      weight: W_NO_CONTRACT,
      label: "agent(s) with an invalid model/color (silent fallback)",
    },
    {
      id: "disallowed-typo",
      caps: false,
      n: sum(r.agents.map((a) => a.disallowedToolIssues.length)),
      weight: W_NO_CONTRACT,
      label: "disallowedTools typo(s) that block nothing",
    },
    {
      id: "allowed-tools-typo",
      caps: false,
      n: sum(r.skills.map((s) => allowedToolTypos(s.allowedTools).length)),
      weight: W_NO_CONTRACT,
      label: "skill allowed-tools typo(s), approving nothing",
    },
  ];
}

/**
 * Whether the surface dirs no harness of the run reads cost points: only when the repo
 * has no surface a harness reads at all ({@link isEmptyMachine}, the one list
 * of what loads, hand-written hooks, MCP and output styles included), the #240
 * shape (skills under `.ai/` and nothing else). Beside a read surface they are most likely another agent
 * tool's folders, which load in that tool, so they are shown as advisory
 * (#1120). The folders of a tool testbud knows by name never get here: they are
 * skipped files (`./unsupported-tools.ts`), not unread ones (#1432).
 */
export function unreadSurfacesCharged(r: ScanReport): boolean {
  return r.unclaimedSurfaces.length > 0 && isEmptyMachine(r);
}

/** The unread folders by name, each with how many files it holds. */
export const unreadFolders = (r: ScanReport): string =>
  r.unclaimedSurfaces
    .map((u) => `${u.dir} (${String(u.files.length)})`)
    .join(", ");

/** The Structure rows about where a surface sits and whether a hook works. */
function layoutRows(r: ScanReport): readonly Deduction[] {
  return [
    {
      // A `skills/` dir inside `.claude-plugin/` is invisible to the harness.
      id: "plugin-layout",
      caps: true,
      n: r.pluginLayoutIssues.length,
      weight: W_NO_DESCRIPTION,
      label:
        "folder(s) inside `.claude-plugin/` the harness never loads (only `plugin.json` belongs there)",
    },
    {
      // A surface dir NO harness of the run reads (#240): charged, because a
      // repo whose skills sit where nothing loads them must not read as clean.
      // Charged ONCE however many dirs (#1100): they are one root cause, a
      // layout no harness reads. Not capping: a sync tool's source dir is read
      // by nothing on purpose. Charged only when nothing else is read: beside
      // a surface a harness does read, the dir is most likely another agent
      // tool's (`.cursor/skills`), so it is shown, not charged (#1120).
      id: "unclaimed",
      caps: false,
      n: unreadSurfacesCharged(r) ? r.unclaimedSurfaces.length : 0,
      weight: W_NO_DESCRIPTION,
      points: unreadSurfacesCharged(r) ? W_NO_DESCRIPTION : 0,
      label: `surface dir(s) none of this repo's harnesses read, so their files never load: ${unreadFolders(r)}`,
    },
    {
      id: "fence",
      caps: true,
      n: r.skillFenceIssues.length,
      weight: W_NO_DESCRIPTION,
      label:
        "skill(s) that never trigger: the frontmatter has no opening `---` line",
    },
    {
      id: "hook-block",
      caps: true,
      n: r.hookBlockFindings.length,
      weight: W_MISSING_HOOK,
      label: "hook(s) seeming to block but silently letting the call through",
    },
    {
      id: "dead-matcher",
      caps: true,
      detector: "hookMatcherIssues",
      n: r.hookMatcherFindings.length,
      weight: W_MISSING_HOOK,
      label:
        "hook matcher(s) not firing as written (dead, or too narrow for real MCP names)",
    },
  ];
}

/**
 * THE table of graded deductions, by the ring that owns each one. The rings,
 * the headline, the cap and the grade line are all derived from it, so a row
 * cannot be charged in the headline and missing from its ring, and a new
 * graded ring without rows does not compile.
 *
 * NB not here, on purpose: an agent that inherits all tools (no `tools:` line)
 * is ADVISORY — omitting the line is a near-universal, legitimate authoring
 * style (a measured OSS sweep of 122 real plugins found 109 whose ONLY finding
 * was this), so it is a least-privilege nudge shown on Structure, never
 * charged. Untested surfaces are a hardening gap, not breakage. An UNGRADED
 * group's findings never reach a scorer (a `GradedView` has none —
 * core/apply-rules.ts). delegationRisks is a ⚠ risk, surfaced, not graded.
 */
export function ringDeductions(r: ScanReport): {
  readonly [K in GradedRingKey]: readonly Deduction[];
} {
  return {
    Truthfulness: truthfulnessRows(r),
    Triggering: triggeringRows(r),
    Structure: [...contractRows(r), ...layoutRows(r)],
    Safety: trifectaDeductions(r),
  };
}

/**
 * Where each row sits in the flat headline list. It is the order the
 * leaderboard lists issues in at equal count and the verdict breaks a cost tie
 * by, kept from before the rows were keyed by ring. A `Record`, so a new row
 * without a place here does not compile.
 */
const HEADLINE_RANK: Record<DeductionId, number> = {
  "trifecta-unit": 0,
  "trifecta-session": 1,
  "missing-hook": 2,
  "hook-event": 3,
  import: 4,
  "skill-ref": 5,
  "no-description": 6,
  overlap: 7,
  "dead-tool": 8,
  "disallowed-typo": 9,
  "allowed-tools-typo": 10,
  frontmatter: 11,
  "frontmatter-value": 12,
  "mcp-server": 13,
  "mcp-hook": 14,
  fence: 15,
  "plugin-layout": 16,
  unclaimed: 17,
  "hook-block": 18,
  "dead-matcher": 19,
};

/**
 * The COMPLETE graded-penalty list a report incurs: {@link ringDeductions},
 * flattened. The leaderboard's single health number, the audit headline and
 * the verdict all read it, and the rings read the same rows, so no surface can
 * charge what another does not show.
 */
export function reportDeductions(r: ScanReport): Deduction[] {
  const rings = ringDeductions(r);
  return sortBy(
    GRADED_RINGS.flatMap((k) => rings[k]),
    (d) => HEADLINE_RANK[d.id],
  );
}

/** The rows that CAP the headline: a {@link Deduction.caps} row with a finding. */
export function confidentBreakages(r: ScanReport): readonly Deduction[] {
  return reportDeductions(r).filter((d) => d.caps && d.n > 0);
}

/**
 * Whether the confident-breakage cap applied to the headline. `binds` is the
 * only state that changes the number; the grade line says so.
 */
export type HeadlineCap =
  | { readonly kind: "none" }
  | { readonly kind: "not-binding" }
  | {
      readonly kind: "binds";
      readonly summed: number;
      readonly at: typeof CONFIDENT_BREAKAGE_CAP;
    };

/** The headline and how it was reached. */
export interface Headline {
  /** What the reader sees: `summed`, or the cap when it binds. */
  readonly overall: number;
  /** `100 − Σ(every graded row)`, clamped to [0,100]: the sum of the rings. */
  readonly summed: number;
  readonly cap: HeadlineCap;
}

/**
 * THE headline. The cap applies to the TOTAL only, never to a ring's own
 * number, so the graded rings always add up to `summed`; a ring with a dead
 * surface is marked instead (`deadSurface`), and the grade line names the cap.
 */
export function headline(r: ScanReport): Headline {
  const { score: summed } = computeIntegrityScore(reportDeductions(r));
  if (confidentBreakages(r).length === 0)
    return { overall: summed, summed, cap: { kind: "none" } };
  if (summed <= CONFIDENT_BREAKAGE_CAP)
    return { overall: summed, summed, cap: { kind: "not-binding" } };
  return {
    overall: CONFIDENT_BREAKAGE_CAP,
    summed,
    cap: { kind: "binds", summed, at: CONFIDENT_BREAKAGE_CAP },
  };
}

/**
 * One printed ring's term in the grade line: the points its rings charged,
 * SUMMED, so the term stays true when the printed number floors at 0.
 */
export interface DerivationTerm {
  readonly ring: PrintedGradedLabel;
  readonly points: number;
}

/** The cap as the grade line needs it: what it cut, to what, and where. */
export interface DerivationCap {
  readonly summed: number;
  readonly at: number;
  readonly deadIn: readonly PrintedGradedLabel[];
}

/**
 * The line under the grade that shows its arithmetic:
 * `= 100 − 18 Integrity − 10 Safety`, plus `= 92, capped at
 * 89 (a dead surface in Integrity)` when the cap binds and `, floored at 0`
 * when the rings charge 100 or more. `null` when nothing is charged.
 */
export function derivationLine(
  terms: readonly DerivationTerm[],
  cap: DerivationCap | undefined,
): string | null {
  const charged = terms.filter((t) => t.points > 0);
  if (charged.length === 0) return null;
  const sumText = [
    "= 100",
    ...charged.map((t) => `− ${String(t.points)} ${t.ring}`),
  ].join(" ");
  if (sum(charged.map((t) => t.points)) >= 100)
    return `${sumText}, floored at 0`;
  if (cap === undefined) return sumText;
  return (
    `${sumText} = ${String(cap.summed)}, capped at ${String(cap.at)} ` +
    `(a dead surface in ${cap.deadIn.join(" and ")})`
  );
}

/** {@link derivationLine} straight from a report, for a surface with no rings. */
export function headlineDerivation(r: ScanReport): string | null {
  const rings = ringDeductions(r);
  const h = headline(r);
  const charge = (k: GradedRingKey): number =>
    100 - computeIntegrityScore(rings[k]).score;
  return derivationLine(
    PRINTED_GRADED_RINGS.map((p) => ({
      ring: p.label,
      points: sum(p.keys.map(charge)),
    })),
    h.cap.kind === "binds"
      ? {
          summed: h.cap.summed,
          at: h.cap.at,
          deadIn: PRINTED_GRADED_RINGS.filter((p) =>
            p.keys.some((k) => rings[k].some((d) => d.caps && d.n > 0)),
          ).map((p) => p.label),
        }
      : undefined,
  );
}

/**
 * What a deduction costs the grade: its own `points` when it has them, else
 * `n × weight`, and either way at most {@link W_CLASS_MAX}. The cap is applied
 * to the result, not to one way of computing it, so no row, present or future,
 * can cost more than one class may. THE one cost; the score and the ranking
 * both read it.
 */
export function deductionCost(d: Deduction): number {
  if (d.n <= 0) return 0;
  return Math.min(d.points ?? d.n * d.weight, W_CLASS_MAX);
}

/**
 * Costliest first; on equal cost the heavier weight first. The ONE ranking the
 * verdict's headline and a ring's finding order share, so the report's headline
 * and the first item under it name the same finding.
 */
export function byCost(a: Deduction, b: Deduction): number {
  return deductionCost(b) - deductionCost(a) || b.weight - a.weight;
}

/**
 * The ONE "N label" renderer, for every surface that prints a deduction: the
 * count, `of M` when the row has a surface it is out of, and the label with
 * its `(s)` resolved against the count.
 */
export function deductionLine(d: Deduction): string {
  return `${deductionCount(d)} ${countedLabel(d, d.label)}`;
}

/**
 * A deduction's label (or its `short`) with `(s)` resolved against what the
 * count reads as: `2 of 15 skills`, and `1 of 15 skills` too, since the noun
 * there is the surface's, not the one unit's.
 */
export function countedLabel(d: Deduction, label: string): string {
  return pluralizeLabel(d.outOf ?? d.n, label);
}

/** A deduction's count as its line leads with it: `6`, or `2 of 15`. */
export function deductionCount(d: Deduction): string {
  return d.outOf === undefined
    ? String(d.n)
    : `${String(d.n)} of ${String(d.outOf)}`;
}

/** Resolve the terse "thing(s)" plural placeholder against a count:
 * n===1 drops the "(s)" ("1 tool"); otherwise it becomes "s" ("3 tools"). */
export function pluralizeLabel(n: number, label: string): string {
  return label.replace(/\(s\)/g, n === 1 ? "" : "s");
}

/** The graded lethal-trifecta exposure of a report. */
export interface TrifectaExposure {
  /** The harness it is worst under; the other numbers are that harness's. */
  readonly harness: string;
  /** Units whose OWN file adds a leg (`cause: "unit"`), charged per unit. */
  readonly exposed: number;
  /** Units that hold only what the session hands them (`cause: "session"` or `"fence"`), charged once. */
  readonly inherited: number;
  /** Model-invocable units that could hold them (subagents + non-user-invoked skills). */
  readonly assessable: number;
  /** The units' row: `min(W_TRIFECTA × exposed, W_TRIFECTA_MAX × exposed/assessable)`, rounded, within `penalty`. */
  readonly unitPenalty: number;
  /** The session's row: `penalty − unitPenalty` (its share is `min(W_TRIFECTA, W_TRIFECTA_MAX × inherited/assessable)`). */
  readonly sessionPenalty: number;
  /** The graded total: both shares summed, capped at `W_TRIFECTA_MAX`, rounded once. See {@link trifectaPenalty}. */
  readonly penalty: number;
}

/**
 * The trifecta penalty, rounded once on the total.
 *
 * `exposed` units add a leg in their own file and are charged per unit;
 * `inherited` units hold only the session's legs and are charged once, at most
 * `W_TRIFECTA`. Each share is capped against `assessable`. The shares are summed
 * BEFORE rounding: rounding each one let a safer move cost a point (12 units:
 * 2 + 2 → 10, but 1 + 3 → 11).
 */
export function trifectaPenalty(
  exposed: number,
  inherited: number,
  assessable: number,
): Pick<TrifectaExposure, "unitPenalty" | "sessionPenalty" | "penalty"> {
  const findings = exposed + inherited;
  if (findings === 0) return { unitPenalty: 0, sessionPenalty: 0, penalty: 0 };
  const share = (n: number): number =>
    (W_TRIFECTA_MAX * n) / Math.max(assessable, findings);
  const unitShare = Math.min(W_TRIFECTA * exposed, share(exposed));
  const sessionShare = Math.min(W_TRIFECTA, share(inherited));
  // a report with a finding is never charged a free 0
  const penalty = Math.max(
    1,
    Math.round(Math.min(W_TRIFECTA_MAX, unitShare + sessionShare)),
  );
  // the two rows split the total; with no inherited units it is all the units'
  const unitPenalty =
    inherited === 0 ? penalty : Math.min(penalty, Math.round(unitShare));
  return { unitPenalty, sessionPenalty: penalty - unitPenalty, penalty };
}

/**
 * The lethal-trifecta exposure a report incurs — the ONE number the Safety ring
 * and the overall grade both read.
 *
 * TWO properties this model must have, both learned the hard way from dogfooding
 * (2026-08-03, a 35-skill repo):
 *
 * 1. **MONOTONE in risk.** A unit that INHERITS all tools holds the full trifecta
 *    *implicitly* and is strictly WORSE than one whose explicit `allowed-tools`
 *    happens to name all three legs — it holds every other capability too. The old
 *    model graded the explicit case at −10 and left the inherited case UNGRADED, so
 *    declaring a tool contract (a genuine risk reduction) could only ever LOWER the
 *    score: a repo measured 70 with 31 of 35 units inheriting everything, then 0
 *    after `allowed-tools` was added to all 35 and the units holding the full
 *    trifecta fell 35/35 → 17/35. The tool called the safer configuration strictly
 *    worse and said nothing about the unsafe one. So BOTH severities count here.
 *
 * 2. **Non-saturating.** With a flat per-unit weight, 35 exposed units and 17
 *    exposed units both blow past the clamp and score 0 — halving your exposure
 *    shows up as no change at all. So the total is ALSO capped against the SHARE
 *    of the model-invocable surface that is exposed: a 35-unit harness with 3
 *    exposed units is genuinely safer than a 3-unit harness where all 3 are.
 *
 * The `min` of the two keeps every existing calibration anchor for small harnesses
 * (1 exposed unit of 1 → −10; the `feature-dev` 3-of-3 shape → −30 → C) while
 * giving a large harness real resolution (34/35 → −29, 17/35 → −15).
 */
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

/**
 * The exposure under the harness it is worst under. A unit is exposed by the
 * tools ONE harness hands it, so its share is of the units that harness loads:
 * counted over both, the clean skills of a second harness would dilute a real
 * exposure in the first. Equal charges go to the one with more units exposed,
 * then by name, so the order the harnesses are read in decides nothing.
 */
export function trifectaExposure(r: ScanReport): TrifectaExposure {
  const [first, ...rest] = map(r.harnesses, (h) => exposureUnder(r, h));
  return rest.reduce((worst, e) => (isWorse(e, worst) ? e : worst), first);
}

/** Whether `a` is the exposure to charge, of the two. */
function isWorse(a: TrifectaExposure, b: TrifectaExposure): boolean {
  const byCharge = a.penalty - b.penalty;
  const byUnits = a.exposed + a.inherited - (b.exposed + b.inherited);
  return (byCharge || byUnits || (a.harness < b.harness ? 1 : -1)) > 0;
}

/** What the units one harness loads can leak, as that harness runs them. */
function exposureUnder(
  r: ScanReport,
  { name, safetyUnits }: HarnessReading,
): TrifectaExposure {
  // 🔴 #392: a unit that only INHERITS the session's tools is one fact about the
  // session, not one per unit — measured 2026-11-23, 406 of 409 skills on 77 real
  // repos were in that state, so per-unit charging graded the session's defaults
  // against every skill directory. Those units are charged ONCE: at most
  // W_TRIFECTA (one cause costs what one exposed unit costs), and never more than
  // their share would have cost before, so a small inheriting minority is not
  // charged more than it was. A fence that closes nothing (`cause: "fence"`) holds
  // no more than the session, so it joins that charge: charging it per unit would
  // make a half-done fence score worse than none. Units whose own file adds a leg
  // keep the per-unit model below. The total stays within W_TRIFECTA_MAX, a ding not a fail.
  // TODO(#461): interim — replace with per-unit legs from the session baseline
  const found = r.trifectaFindings.filter((t) => t.harnesses.includes(name));
  const inherited = found.filter(
    (t) => t.finding.cause === "session" || t.finding.cause === "fence",
  ).length;
  const all = found.length;
  const exposed = all - inherited;
  // The assessable surface mirrors the Safety ring's own n/a rule: subagents plus
  // model-invocable skills (a user-invoked skill can't be hijacked by attacker
  // content, so it is neither exposed nor assessable). Never below the exposed
  // count — a finding always comes FROM a unit, so a report that carries findings
  // without the units (a hand-built fixture) still charges for them.
  const assessable = Math.max(safetyUnits, all);
  return {
    harness: name,
    exposed,
    inherited,
    assessable,
    ...trifectaPenalty(exposed, inherited, assessable),
  };
}

/** The detector both trifecta rows count, one finding per unit. */
const TRIFECTA_DETECTOR = "lethalTrifectaIssues";

/** The two trifecta rows: units that add a leg (per unit) and the session (once). */
function trifectaDeductions(r: ScanReport): readonly Deduction[] {
  const trifecta = trifectaExposure(r);
  return [
    {
      id: "trifecta-unit",
      caps: false,
      detector: TRIFECTA_DETECTOR,
      n: trifecta.exposed,
      outOf: trifecta.assessable,
      weight: W_TRIFECTA,
      points: trifecta.unitPenalty,
      ...TRIFECTA_TEXT,
    },
    {
      id: "trifecta-session",
      caps: false,
      detector: TRIFECTA_DETECTOR,
      n: trifecta.inherited,
      weight: W_TRIFECTA,
      points: trifecta.sessionPenalty,
      ...SESSION_TRIFECTA_TEXT,
    },
  ];
}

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
      return "no loadable plugin surface";
    case "lsp-only":
      return "nothing testbud checks: LSP servers only";
    case "unverified-instructions":
      return "an instruction file alone, its references unverified";
  }
}

/**
 * THE shared integrity score — `100 − Σ(all graded penalties)`, clamped to
 * [0,100]. Both the leaderboard's single health number AND the audit's headline
 * overall read this, so the two can never disagree (the summed model is the
 * honest one — averaging rings would dilute a real problem). Returns the score
 * plus the per-item deductions so callers render their own issue/finding lists.
 */
export function computeIntegrityScore(deductions: readonly Deduction[]): {
  score: number;
  penalty: number;
} {
  const penalty = sum(deductions.map(deductionCost));
  return { score: Math.max(0, 100 - penalty), penalty };
}

/** Deterministic structural-health score for one scanned plugin. */
export function scoreReport(r: ScanReport): {
  score: number | null;
  issues: string[];
} {
  // An empty machine has nothing to grade, so it gets no score. A command-only,
  // MCP-only or HOOKS-only plugin IS a legitimate plugin with something to check
  // — Anthropic ships command-only plugins in its own marketplace, and a repo
  // can reasonably ship gates and nothing else — so each of them is scored.
  //
  // 🔴 Asked of `isEmptyMachine`, never re-enumerated here. The hand-written copy
  // that used to sit on this line had dropped the hand-written hook lines, so a hooks-only
  // plugin scored 0 while `auditScore` — which does ask the predicate — scored the
  // same report 100 (#199). Two lists mean two answers.
  // NOT SCORED is not 0: a 0 rendered as F for plugins the harness loads (an
  // LSP-only plugin) and for a directory with nothing in it alike (#1098).
  if (isEmptyMachine(r)) {
    return { score: null, issues: [notScoredLine(notScoredOf(r))] };
  }

  // A confident breakage caps the score — a summed model dilutes one real
  // breakage among clean siblings. See CONFIDENT_BREAKAGE_CAP for the measurement.
  const score = headline(r).overall;

  const issues: string[] = [];
  for (const d of reportDeductions(r)) {
    if (d.n === 0) continue;
    issues.push(deductionLine(d));
  }
  // Sort issues by cost (worst first) so the report leads with what matters.
  issues.sort((a, b) => Number(b.split(" ")[0]) - Number(a.split(" ")[0]));
  // Advisory notes are surfaced for visibility but DON'T affect the score, so they
  // come AFTER the real (score-affecting) issues:
  //   - inherit-all (no tool contract): a least-privilege NUDGE, not breakage —
  //     see reportDeductions for the full rationale.
  //   - untested surfaces: a hardening gap, not breakage.
  const noContract = agentsWithoutContract(r);
  if (noContract > 0) {
    issues.push(
      `${String(noContract)} ${pluralizeLabel(noContract, "agent(s) inherit all tools (no contract) (advisory)")}`,
    );
  }
  if (r.untested > 0) {
    issues.push(
      `${String(r.untested)} ${pluralizeLabel(r.untested, "untested surface(s) (advisory)")}`,
    );
  }
  return { score, issues };
}
