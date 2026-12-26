/**
 * Category scoring for `testbud audit` — the Lighthouse rings.
 *
 * A single structural-health number (the leaderboard's `scoreReport`) ranks
 * plugins, but it hides WHERE a harness is weak. This buckets the SAME
 * deterministic findings into six categories — Truthfulness, Triggering,
 * Structure, Safety, Tested, Evaluated — each a 0–100 ring, as a DIAGNOSTIC breakdown
 * beneath one headline `overall` = `100 − Σ(all graded penalties)` (the SAME
 * summed model as the leaderboard's single health number, via the shared
 * `computeIntegrityScore` — so the two surfaces never disagree). Same detectors,
 * no re-detection (one-detector-no-drift); all deterministic, no execution.
 *
 * SAFETY is fed by the STATIC lethal-trifecta capability check
 * (`lethalTrifectaIssues` → `report.trifectaFindings`): a unit holding all three
 * capability legs is a prompt-injection exfil path detectable from the tool-SET
 * alone — nothing executes, so it sidesteps the confinement blocker. A `"hard"`
 * (explicit all-three) finding AND an `"advisory"` (inherits-all) one are BOTH
 * graded — an inherited contract holds the three legs implicitly and every other
 * capability besides, so grading only the explicit case made hardening LOWER the
 * score. The cost is capped against the SHARE of the surface exposed
 * (`W_TRIFECTA=10` per unit, `W_TRIFECTA_MAX=30` total — a DING, not a fail: it
 * dents the grade without a catastrophic F for a pattern official plugins ship by
 * design). NB the EXECUTING
 * "do your hooks actually block?" disaster-battery is STILL not an `audit` ring:
 * running arbitrary hooks safely needs cross-platform confinement that isn't
 * shipped yet, so the battery lives in the `testbud` testing API via
 * `guardrail-check`/`runGuardrail`, where you opt in explicitly.
 *
 * TESTED vs EVALUATED are two rings, not one, because a harness and an eval differ
 * on COST (free vs paid model calls), on CADENCE (every push vs scheduled) and on
 * the QUESTION ANSWERED (does this gate still catch what it claims? vs does this
 * skill fire at all?). Folded together, a repo with complete deterministic coverage
 * and no evals scored identically to a repo with neither.
 *
 * A category that can't be assessed scores `null` (n/a) and is EXCLUDED from the
 * overall — never a false 0. `Evaluated` adds a THIRD state on top of that
 * (`notMeasured`): the run never asked the firing question, which is not the same
 * fact as "asked and got zero". Pure over the `ScanReport`, so it's fully testable.
 */
import { folderReader } from "./core/folder-reader.js";
import {
  triggerRateEvalRemedy,
  type TriggerRateRoute,
} from "./core/trigger-rate-route.js";
import {
  gradeFor,
  CONFIDENT_BREAKAGE_CAP,
  computeIntegrityScore,
  deductionCount,
  byCost,
  deductionLine,
  derivationLine,
  GRADED_RINGS,
  headline,
  isEmptyMachine,
  notScoredLine,
  notScoredOf,
  type NotScored,
  type Grade,
  pluralizeLabel,
  PRINTED_RINGS,
  ringDeductions,
  SKILL_REFS_GRADED,
  skillRefDeduction,
  trifectaExposure,
  installedSkillsLine,
  agentsWithoutContract,
  type AdvisoryRingKey,
  type Deduction,
  type GradedRingKey,
  type PrintedGradedLabel,
  type PrintedRing,
} from "./score-core.js";
import { uncheckedHooks, uncheckedHooksFinding } from "./audit-wiring-claim.js";
import { heldLabel } from "./held-label.js";
import { instructionsOf, referencesUnverified } from "./scan.js";
import type { ScanInstructions, ScanReport } from "./scan.js";
import type { StampReading } from "./core/compiled-stamp.js";
import type { GradedView } from "./core/apply-rules.js";
import {
  groupFindings,
  groupLine,
  type FindingGroup,
  type NamedFinding,
} from "./core/finding-groups.js";
import { groupBlock, plain, type Paint, type Tone } from "./term-render.js";

/**
 * The six ring keys the JSON carries. A person reads them grouped
 * ({@link PRINTED_RINGS}: Integrity, Safety, Tests & evals); the keys
 * themselves are the wire contract and do not change.
 */
export type CategoryKey = GradedRingKey | AdvisoryRingKey;

export interface CategoryScore {
  readonly key: CategoryKey;
  /** 0–100, or `null` when the category isn't assessable (n/a — excluded from overall). */
  readonly score: number | null;
  /** Relative weight in the overall (equal by default — tune later). */
  readonly weight: number;
  /**
   * `score: null` because this run never ASKED the question — as distinct from
   * `null` because there was nothing to ask about (plain n/a) and from a measured
   * `0`. Reporting the absence of a check as the result of a check is exactly what
   * this tool flags in other people's harnesses; the `Evaluated` ring would do it
   * if a headless read scored 0 for "no firing measured". A `notMeasured` ring
   * carries a finding NAMING the command that would measure it.
   */
  readonly notMeasured?: boolean;
  /**
   * Advisory categories are shown but EXCLUDED from the overall grade. An untested
   * surface (or any best-practice gap) is a HARDENING signal, not a broken harness
   * — it must never drag the grade down, so `audit` doesn't read as F on a clean
   * repo that simply hasn't written tests yet. The grade reflects what's BROKEN.
   */
  readonly advisory?: boolean;
  /** Human-readable deductions / notes, worst first; empty when clean. */
  readonly findings: readonly string[];
  /**
   * The findings above that are shown but never charged (advisory), a subset of
   * {@link findings}, so a surface that ranks findings can leave them out.
   * Absent when the ring has none.
   */
  readonly advisoryFindings?: readonly string[];
  /**
   * The same findings, grouped, for a surface that lays a finding out in parts
   * (the terminal, the PR comment): each group's one-line form
   * (`groupLine`) is also in {@link findings}, so a reader of `findings` alone
   * loses nothing. Absent when the ring has nothing to group.
   */
  readonly groups?: readonly FindingGroup[];
  /**
   * The ring holds a finding that means a surface is definitively dead
   * (`Deduction.caps`). The NUMBER stays what the ring charges, so the graded
   * rings add up to the headline; the BAND is held below healthy instead
   * ({@link ringBandScore}), so a dead surface never reads green. Absent when
   * the ring has none.
   */
  readonly deadSurface?: true;
}

/**
 * The audit's headline and its rings. Two shapes, told apart by `grade`: a
 * SCORED audit carries a number and a letter, an UNSCORED one carries `null`
 * for both — there was nothing testbud checks, which is not a 0 and never an F
 * (#1098). `tsc` holds every renderer to that: none can print a letter without
 * first asking which shape it has.
 */
export type AuditScore = ScoredAudit | UnscoredAudit;

/** What both shapes of {@link AuditScore} carry. */
interface AuditScoreRings {
  readonly categories: readonly CategoryScore[];
  /**
   * An instruction file was read and NOT ONE surface was — the state #240 was
   * filed about. It is not `empty` (there is something to grade: refs, layout),
   * so it carries a real score; but a score over zero skills, zero agents and
   * zero commands must not be printed as if the machine had been inspected.
   */
  readonly instructionsOnly: boolean;
  /**
   * Present only when the confident-breakage cap BINDS: the graded rings sum
   * to `summed`, and the headline reads `at` because a surface is dead. The
   * grade line ({@link gradeDerivation}) says so.
   */
  readonly cap?: { readonly summed: number; readonly at: number };
}

/** An audit with something to grade. */
export interface ScoredAudit extends AuditScoreRings {
  /**
   * The headline score — `100 − Σ(all graded penalties)`, clamped to [0,100]
   * (the SAME summed model as the leaderboard's single health number, computed by
   * the shared {@link computeIntegrityScore}, so the two surfaces never disagree).
   * The per-category rings below are a DIAGNOSTIC breakdown, not the headline: a
   * plugin whose only issue is Structure −30 shows Structure 70 in the breakdown
   * AND overall 70 (averaging the rings would dilute that to ~90).
   */
  readonly overall: number;
  readonly grade: Grade;
  readonly empty: false;
}

/**
 * An audit with nothing testbud checks: every ring n/a, and no headline. One
 * variant per reason, so `empty` and `notScored` cannot disagree: nothing loads
 * at all, or the harness loads only what testbud checks none of, such as LSP
 * servers. `empty` says the repository has nothing anywhere: the CLI says
 * "nothing to audit" and exits 2. A root with no agent files beside folders
 * that have some is `no-surface` and not empty.
 */
export type UnscoredAudit =
  | Unscored<"no-surface", boolean>
  | Unscored<"lsp-only", false>
  | Unscored<"unverified-instructions", false>;

/** One reason an audit has no grade, with its `empty` flag fixed by the reason. */
interface Unscored<
  K extends NotScored["kind"],
  E extends boolean,
> extends AuditScoreRings {
  readonly overall: null;
  readonly grade: null;
  readonly empty: E;
  readonly instructionsOnly: false;
  /** Why there is no grade; {@link notScoredLine} words it. */
  readonly notScored: Extract<NotScored, { readonly kind: K }>;
}

/** The unscored audit for a reason, with the `empty` flag that reason implies. */
function unscored(
  notScored: NotScored,
  categories: readonly CategoryScore[],
): UnscoredAudit {
  const rings = {
    overall: null,
    grade: null,
    instructionsOnly: false,
    categories,
  } as const;
  switch (notScored.kind) {
    case "no-surface":
      return { ...rings, empty: notScored.elsewhere !== true, notScored };
    case "lsp-only":
      return { ...rings, empty: false, notScored };
    case "unverified-instructions":
      return { ...rings, empty: false, notScored };
  }
}

// Per-item penalties are the SHARED leaderboard weights (imported above) so the
// category rings and the single health number can never drift.

/**
 * The command that answers the firing question — named, not alluded to. The
 * eval it names is the harness's trigger-rate route (`triggerRateEvalRemedy`),
 * never a literal here; a caller that resolved no route gets the interactive
 * half only, rather than another harness's API.
 */
function measureFiringCommand(route: TriggerRateRoute | undefined): string {
  const measure = "run `npx testbud audit` interactively to measure";
  return route === undefined
    ? measure
    : `${measure}, or ${triggerRateEvalRemedy(route)}`;
}

export interface AuditScoreOptions {
  /**
   * Did THIS run actually execute the skill-firing tier? A plain `audit` is a
   * deterministic read: headless (`--json`, `--no-interactive`, a pipe) it never
   * runs the executing checks and prints "Executing checks (safety battery · live
   * MCP · skill firing) skipped". That skip is a real signal and it is threaded
   * here, so the `Evaluated` ring can say "not measured" instead of scoring a 0 it
   * did not earn. Default false — the honest default for a pure read.
   */
  readonly firingMeasured?: boolean;
  /**
   * The audited harness's trigger-rate route (`adapterTriggerRateRoute`), which
   * the `Evaluated` ring names as the eval to add. Absent: the ring names only
   * the interactive measurement.
   */
  readonly triggerRateRoute?: TriggerRateRoute;
  /**
   * Whether the repository has setups beside the audited one (`RepoSetups`):
   * an audited root with no agent files of its own is then not an empty
   * repository. Absent where nobody looked, as for one directory of many.
   */
  readonly hasOtherSetups?: boolean;
}

/** The rows a ring charged, as finding lines, the largest count first. */
function rowLines(rows: readonly Deduction[]): string[] {
  return rows
    .filter((d) => d.n > 0)
    .sort(byCost)
    .map(deductionLine);
}

/**
 * A graded ring from its rows in {@link ringDeductions}: `100 − Σ(rows)`,
 * clamped at 0, and never capped, so the graded rings add up to the headline.
 * `null` only when the ring has nothing to assess AND charged nothing: a ring
 * the headline charged is never shown as n/a.
 */
function gradedRing(
  key: GradedRingKey,
  rows: readonly Deduction[],
  o: {
    readonly findings: readonly string[];
    readonly notApplicable: boolean;
    /** Findings shown after the charged ones, never charged. */
    readonly advisory?: readonly string[];
  },
): CategoryScore {
  const advisory = o.advisory ?? [];
  const { score, penalty } = computeIntegrityScore(rows);
  const dead = rows.some((d) => d.caps && d.n > 0);
  return {
    key,
    score: o.notApplicable && penalty === 0 ? null : score,
    weight: 1,
    findings: [...o.findings, ...advisory],
    ...(advisory.length > 0 ? { advisoryFindings: [...advisory] } : {}),
    ...(dead ? { deadSurface: true as const } : {}),
  };
}

function truthfulness(r: ScanReport): CategoryScore {
  const rows = ringDeductions(r).Truthfulness;
  // Shown, never charged, until the detector's precision is measured.
  const refs = skillRefDeduction(r);
  const advisoryRefs =
    !SKILL_REFS_GRADED && refs.n > 0
      ? [`${deductionLine(refs)} (experimental: precision not measured)`]
      : [];
  return gradedRing("Truthfulness", rows, {
    findings: rowLines(rows),
    advisory: advisoryRefs,
    notApplicable: false,
  });
}

/**
 * Why the Triggering ring has no number: no skill sits where the harness loads
 * skills. Said as a reason, not as a finding: it costs nothing, and a repo with
 * skills somewhere the harness does not look (#240) learns where to look.
 */
const NO_SKILL_TO_TRIGGER =
  "skill triggering not scored: no skills where the harness loads them";

function triggering(r: ScanReport): CategoryScore {
  // 🔴 NO SKILL READ IS NOT A PERFECT SCORE. Every input below is drawn from
  // `r.skills`, so with an empty list the rows sum zero penalties and the ring
  // would read 100 — a number about nothing. That is how a repo whose skills
  // live in a directory this tool does not know by name (#240) audits as A: the
  // zero guard `isEmptyAudit` is switched off by the presence of an instruction
  // file, and the graders then run over empty arrays. `evaluated()` below
  // already answers this shape with `null`; this is the same answer for the
  // same reason.
  const rows = ringDeductions(r).Triggering;
  const noSkill = r.skills.length === 0;
  const ring = gradedRing("Triggering", rows, {
    findings: rowLines(rows),
    notApplicable: noSkill,
  });
  return ring.score === null
    ? {
        ...ring,
        findings: [NO_SKILL_TO_TRIGGER],
      }
    : ring;
}

/** The compiled skills and agents whose stamp reads `kind`, by reported path. */
function stampedUnits(
  r: ScanReport,
  test: (stamp: StampReading) => boolean,
): readonly string[] {
  return [...r.agents, ...r.skills]
    .filter((u) => u.stamp !== undefined && test(u.stamp))
    .map((u) => u.path);
}

/** The advisory line for undeclared MCP servers, or none. */
function undeclaredMcpLine(r: ScanReport): readonly string[] {
  const servers = [
    ...new Set(r.agents.flatMap((a) => a.mcpToolIssues.map((i) => i.server))),
  ];
  return servers.length > 0
    ? [
        `${String(servers.length)} ${pluralizeLabel(servers.length, "MCP server(s)")} agents use that the plugin doesn't declare: ${servers.join(", ")} (fine if the user or project config provides them; advisory)`,
      ]
    : [];
}

/** Folders by name, each with how many files it holds. */
const foldersText = (folders: ScanReport["unclaimedSurfaces"]): string =>
  folders.map((u) => `${u.dir} (${String(u.files.length)})`).join(", ");

const surfaceDirs = (n: number): string =>
  `${String(n)} ${pluralizeLabel(n, "surface dir(s)")}`;

/** The note on the folders no known agent reads (`folderReader`), or `null`. */
export function unknownFoldersFinding(
  r: Pick<ScanReport, "unclaimedSurfaces">,
): string | null {
  const unknown = r.unclaimedSurfaces.filter(
    (u) => folderReader(u).kind === "unknown",
  );
  return unknown.length === 0
    ? null
    : `testbud does not know which agent reads ${surfaceDirs(unknown.length)}: ${foldersText(unknown)}. This doesn't change your grade`;
}

/** The advisory lines for folders of surfaces no harness of the run reads. */
function unreadDirsLines(r: ScanReport): readonly string[] {
  const known = r.unclaimedSurfaces.filter(
    (u) => folderReader(u).kind === "known",
  );
  const unknown = unknownFoldersFinding(r);
  return [
    ...(known.length > 0
      ? [
          `${surfaceDirs(known.length)} none of this repo's harnesses read: ${foldersText(known)}. Another tool may load them, so this doesn't change your grade`,
        ]
      : []),
    ...(unknown === null ? [] : [unknown]),
  ];
}

/** One advisory line naming units, or none when the list is empty. */
function unitsLine(paths: readonly string[], label: string): readonly string[] {
  return paths.length > 0
    ? [`${String(paths.length)} ${label}: ${paths.join(", ")}`]
    : [];
}

const accepted = (stamp: StampReading): boolean =>
  stamp.optOut.kind === "accepted";

function structure(r: ScanReport): CategoryScore {
  const rows = ringDeductions(r).Structure;
  const noContract = agentsWithoutContract(r);
  // inherit-all (no `tools:` line) is ADVISORY, not graded: it's surfaced as a
  // least-privilege NUDGE but never lowers the Structure ring. WHY: omitting the
  // tool contract is a near-universal, legitimate authoring style (a measured OSS
  // sweep of 122 real plugins found 109 whose only finding was this), so grading
  // it would make `audit` cry wolf on idiomatic subagents. See ringDeductions.
  const advisory = [
    ...(noContract > 0
      ? [
          `${String(noContract)} agent(s) inherit all tools (no contract) (advisory)`,
        ]
      : []),
    // A compiled skill or agent edited by hand no longer says what its spec
    // says. Advisory like `lint`'s integrity rule: surfaced, never graded.
    ...unitsLine(
      stampedUnits(r, (s) => s.integrity.kind === "tampered"),
      "compiled skill/agent file(s) edited since compile — edit the spec and recompile (advisory)",
    ),
    // An agent naming an MCP server the plugin doesn't declare (#1107): the
    // server may come from the user's or the project's MCP config, which is not
    // in the repo, so the tool is not provably dead. Counted by server.
    ...undeclaredMcpLine(r),
    ...unreadDirsLines(r),
    ...[uncheckedHooksFinding(r) ?? []].flat(),
  ];
  return gradedRing("Structure", rows, {
    findings: rowLines(rows),
    advisory,
    notApplicable: false,
  });
}

/**
 * The Safety ring's trifecta lines: the units row, and the session row with the
 * groups that name its units (its own line only when no group carries the count),
 * the costlier row first ({@link byCost}), so the ring opens on what the verdict's
 * headline names.
 */
function trifectaLines(
  rows: readonly Deduction[],
  groups: readonly FindingGroup[],
  folded: boolean,
): readonly string[] {
  const line = (d: Deduction): readonly string[] =>
    d.n > 0 ? [deductionLine(d)] : [];
  // rows are [units, session] (`trifectaDeductions`).
  const blocks = rows.map((d, i) => ({
    d,
    lines:
      i === 0
        ? line(d)
        : [...(folded ? [] : line(d)), ...groups.map(groupLine)],
  }));
  return [...blocks].sort((a, b) => byCost(a.d, b.d)).flatMap((b) => b.lines);
}

/**
 * SAFETY — fed by the STATIC lethal-trifecta check (`report.trifectaFindings`), a
 * GRADED ring. EVERY unit holding all three capability legs counts — the ones
 * that only inherit the session once, as one cause (#392) — whether a
 * subagent's `tools:` NAMED them (`"hard"`) or the unit INHERITED them
 * (`"advisory"` — a subagent with no `tools:` line, or a skill with no
 * `disallowed-tools:` fence, which is every skill by default: `allowed-tools:` is
 * a pre-approval and restricts nothing). Grading only the explicit case made the
 * ring non-monotone:
 * declaring a tool contract — a genuine risk REDUCTION — could only ever lower the
 * score. The penalty is the shared {@link trifectaExposure} (capped against the
 * share of the surface exposed), the SAME number `reportDeductions` sums into the
 * overall, so the ring and the headline agree.
 *
 * Scores `null` (n/a, excluded from the overall) when there's NO tool-bearing
 * surface to assess at all — no subagents AND no model-invocable skills. A
 * user-invoked skill carries no model-driven trifecta risk, so it doesn't count
 * as an assessable surface. When there ARE assessable surfaces but no trifecta,
 * the ring is a clean 100.
 */
function safety(r: ScanReport): CategoryScore {
  const exposure = trifectaExposure(r);
  if (exposure.assessable === 0) {
    return {
      key: "Safety",
      score: null,
      weight: 1,
      findings: [
        "no tool-bearing surface to assess",
        ...installedSkillsLine(r),
      ],
    };
  }
  const rows = ringDeductions(r).Safety;
  // One line per distinct finding, naming every unit in it (`groupFindings`): a
  // cause the session supplies to eight skills is one fact, and so is the same
  // pre-approval in three. 🔴 #392: the session's units are still charged once —
  // that is `trifectaExposure`'s arithmetic, not this text.
  const { groups, folded } = withSessionCount(r, sessionCount(rows));
  return {
    ...gradedRing("Safety", rows, {
      findings: trifectaLines(rows, groups, folded),
      // Shown, never charged: skills graded in their own package, and units
      // whose author accepted the session's tools in their own spec.
      // Author-attested — the stamp proves testbud wrote the marker from a spec
      // that exists, not that the risk is gone.
      advisory: [
        ...installedSkillsLine(r),
        ...unitsLine(
          stampedUnits(r, accepted),
          "unit(s) accepted as dangerously-unrestricted by their author (author-attested, not scored)",
        ),
      ],
      notApplicable: false,
    }),
    ...(groups.length > 0 ? { groups } : {}),
  };
}

/**
 * The session row's count alone, for a group header that already says what
 * the units share: `6 skills or subagents, counted as one finding` (`N of M` when the row
 * counts out of the surface). Empty when nothing inherits.
 */
function sessionCount(rows: readonly Deduction[]): readonly string[] {
  const row = rows.find((d) => d.id === "trifecta-session");
  return row === undefined || row.n === 0
    ? []
    : [
        `${deductionCount(row)} ${pluralizeLabel(row.n, "skill(s) or subagent(s)")}, counted as one finding`,
      ];
}

const groupKey = (f: Omit<FindingGroup, "names">) =>
  JSON.stringify([f.problem, f.edit, f.harnesses]);

type TrifectaItem = ScanReport["trifectaFindings"][number];

/** One unit's finding, saying whose it is when not every harness shares it. */
const namedTrifecta = (r: ScanReport, f: TrifectaItem): NamedFinding => ({
  name: f.name,
  problem: `${f.finding.problem}${heldLabel(r, f)}`,
  edit: f.finding.edit,
  harnesses: f.harnesses,
});

/** One group holds every unit the session row counts, and no other. */
const holdsTheCount = (
  r: ScanReport,
  inheriting: number,
  holders: readonly FindingGroup[],
): boolean =>
  holders.length === 1 && trifectaExposure(r).inherited === inheriting;

/**
 * The advisory trifecta groups, with the session row's count (`6 skills or
 * subagents, counted as one finding`) folded into the header of the one group that holds
 * every inheriting unit; the header already says what they share, so only the
 * count is added. #622: the verdict names that count, so the ring must show it
 * too, and as part of the group that names the units rather than as a second
 * finding about the same cause. `folded` is false when no single group holds them
 * all (none, or several: #1053), or when the group also names units another
 * harness loads, which the count leaves out: the caller then prints the full
 * session line.
 */
function withSessionCount(
  r: ScanReport,
  session: readonly string[],
): { readonly groups: readonly FindingGroup[]; readonly folded: boolean } {
  const advisory = r.trifectaFindings.filter(
    (f) => f.finding.severity === "advisory",
  );
  const said = (f: TrifectaItem): NamedFinding => namedTrifecta(r, f);
  const groups = groupFindings(advisory.map(said));
  const inheriting = advisory.filter(
    (f) => f.finding.cause === "session" || f.finding.cause === "fence",
  );
  const inherited = new Set(inheriting.map((f) => groupKey(said(f))));
  if (session.length === 0) return { groups, folded: true };
  const holders = groups.filter((g) => inherited.has(groupKey(g)));
  // #1053: the count goes beside the names only when ONE group names every
  // inheriting unit. Split across groups, it would sit beside a part of them,
  // so it stays the ring's own line, printed once.
  const [only] = holders;
  if (!holdsTheCount(r, inheriting.length, holders))
    return { groups, folded: false };
  return {
    groups: groups.map((g) =>
      g === only ? { ...g, problem: `${g.problem} (${session.join("")})` } : g,
    ),
    folded: true,
  };
}

/**
 * TESTED — DETERMINISTIC harness coverage only (`*.harness.*`, plus any custom
 * `include`):
 * free, milliseconds, every push. It answers "does this gate still catch what it
 * claims?" The real-model tier is a SEPARATE ring ({@link evaluated}) because it
 * differs on cost, on cadence AND on the question it answers — folding both into
 * one number made "complete deterministic coverage, no evals" score identically
 * to "neither", and made the prescription ("add a test/eval") span three orders of
 * magnitude in cost without saying which.
 */
/**
 * The Tested ring's number: the share of surfaces a harness covers, the same
 * kind of number as Evaluated and the `X/T tested` the first screen prints. A
 * per-surface penalty printed "55" for 0 of 15 tested, beside "15 of 15 have no
 * harness". Both tiers count over one surface set (`evaluable`), so the gap is
 * never above it.
 */
function testedScore(gap: number, surfaces: number): number {
  return surfaces === 0 ? 100 : Math.round((100 * (surfaces - gap)) / surfaces);
}

/** The Tested ring's one line for `n` surfaces with no harness, if any. */
function untestedLine(n: number): readonly string[] {
  return n > 0
    ? [
        `${String(n)} ${pluralizeLabel(n, "surface(s) with no testbud harness (deterministic, free)")}`,
      ]
    : [];
}

/**
 * Why Tested has no number, or `null` when it has one. With nothing to count, 100
 * would read as "tested": no surface on disk (the guard `triggering()` above and
 * `evaluated()` below share), or only hook lines nobody measured.
 */
function noTestedNumber(r: ScanReport): CategoryScore | null {
  const why = whyNothingCounted(r);
  return why === null
    ? null
    : {
        key: "Tested",
        score: null,
        weight: 1,
        advisory: true,
        findings: [why],
      };
}

function whyNothingCounted(r: ScanReport): string | null {
  if (isEmptyMachine(r)) return "no surface to test";
  const unchecked = uncheckedHooks(r);
  const counted = r.untestedHarness + r.evaluable;
  return unchecked === null || counted > 0
    ? null
    : `${unchecked}: coverage not measured`;
}

function tested(r: ScanReport): CategoryScore {
  const none = noTestedNumber(r);
  if (none !== null) return none;
  const { untestedHarness } = r;
  // Say TESTBUD-NATIVE explicitly — this counts `.harness.mjs`/`.test.*`, not
  // whether a surface is tested at all, so the label must not read as "untested".
  // No slash: this sentence is about the FREE tier and nothing else.
  const score = testedScore(untestedHarness, r.evaluable);
  const findings = untestedLine(untestedHarness);
  // ADVISORY: a hardening gap, not breakage — shown but EXCLUDED from the overall
  // grade (so a clean-but-untested repo is never graded F). And because it counts
  // only testbud-native tests, a repo with its OWN test setup gets an honest context
  // note so the number is read as "optional", not "you don't test" (G3 — don't
  // measure the wrong thing).
  const contextualized =
    r.ownTestSignal && untestedHarness > 0
      ? [
          ...findings,
          "your own test setup was detected, so testbud-native skill coverage is optional",
        ]
      : findings;
  // 🔴 COVERED BY PLACEMENT ALONE — the execution tier, finally said out loud.
  //
  // `colocated` evidence means a test file NAMED after the surface sits BESIDE it. That is
  // a claim about the filesystem, and the provenance line already admits it ("this says the
  // file EXISTS, not that it ran"). Nobody reads a provenance line. When `executed` is zero
  // across the whole corpus, EVERY surface counted here rests on a filename, and the number
  // above reads as health it has not earned.
  //
  // Measured in a real consumer 2026-08-18: 26 colocated, 0 executed — while its CI invoked
  // exactly those harnesses in a job that never installed the `claude` CLI, so each one
  // called `skip()` and the step reported success. Coverage looked fine the entire time.
  //
  // Deliberately NOT "your CI does not run these": that needs parsing CI config, and the
  // grep-shaped version accuses a healthy repo, because real workflows invoke harnesses by
  // GLOB and name no file. This says only what the run records say, so it cannot be wrong
  // about a repo it has not looked at.
  //
  // ⚠️ KNOWN LIMIT, stated rather than hidden: the threshold is CORPUS-WIDE, so ONE recorded
  // run anywhere silences it for every surface. That is what the data supports — the evidence
  // this receives is an aggregate tally, not a per-surface verdict — and the same consumer
  // demonstrates the cost: it read 0 executed / 26 colocated in the morning and 16 / 26 by
  // evening, after which twenty-six surfaces resting on a filename would no longer be named.
  // Sharpening this means carrying evidence per surface, which is a change to the producer,
  // not to this sentence. Until then it catches the state that actually shipped (a corpus
  // where the tier is entirely absent) and stays quiet the moment the tier exists at all.
  const ev = r.coverageEvidence;
  const placementOnly =
    ev.executed === 0 && ev.colocated > 0
      ? [
          ...contextualized,
          `${String(ev.colocated)} ${pluralizeLabel(ev.colocated, "surface(s)")} counted as covered by PLACEMENT only: ` +
            `no run on record ever exercised one`,
        ]
      : contextualized;
  return {
    key: "Tested",
    score,
    weight: 1,
    advisory: true,
    findings: placementOnly,
  };
}

/**
 * EVALUATED — REAL-MODEL coverage (`*.eval.mjs`): paid, minutes, scheduled. It
 * answers the one question the deterministic read cannot — does a skill FIRE at
 * all? Advisory, like Tested.
 *
 * THREE states, not two, and the third is the point:
 *
 *   - a NUMBER  — measured: evals exist here, this is their coverage percentage.
 *   - `0`       — the firing tier RAN this session and nothing covers these
 *                 surfaces. A real, earned zero.
 *   - NOT MEASURED (`score: null` + `notMeasured`) — nothing asked. No evals on
 *                 disk AND the executing checks were skipped (headless / `--json`
 *                 / a remembered no). The audit knows NOTHING about firing here.
 *
 * Collapsing the third into the first would report the ABSENCE of a check as the
 * RESULT of a check — precisely the pattern this product exists to name in other
 * people's repositories. The report already states the distinction in prose ("Do
 * your N skills actually fire? The deterministic read can't tell…") and used to
 * fold it into one score anyway. In the `notMeasured` state the ring NUDGES with
 * the command that would answer the question.
 *
 * `null` WITHOUT `notMeasured` is the ordinary n/a: no surface to evaluate at all.
 */
function evaluated(r: ScanReport, opts: AuditScoreOptions): CategoryScore {
  const firingMeasured = opts.firingMeasured === true;
  const { evaluable, unevaluated } = r;
  if (evaluable === 0) {
    return {
      key: "Evaluated",
      score: null,
      weight: 1,
      advisory: true,
      findings: ["no surface a real model could be measured on"],
    };
  }
  const evalCovered = evaluable - unevaluated;
  const gap = `${String(unevaluated)} ${pluralizeLabel(
    unevaluated,
    "surface(s) never measured with a real model",
  )}`;
  // Nothing on disk measures firing AND nothing ran this session → the question
  // was never asked. Say that, and name the command — do NOT score it a 0.
  if (evalCovered === 0 && !firingMeasured) {
    return {
      key: "Evaluated",
      score: null,
      weight: 1,
      advisory: true,
      notMeasured: true,
      findings: [
        gap,
        `not measured: ${measureFiringCommand(opts.triggerRateRoute)}`,
      ],
    };
  }
  // A straight coverage percentage, so the zero state is a LITERAL 0 — "the
  // firing tier was available and nothing covers these surfaces" — and can never
  // be confused with the null above.
  return {
    key: "Evaluated",
    score: Math.round((100 * evalCovered) / evaluable),
    weight: 1,
    advisory: true,
    findings: unevaluated > 0 ? [gap] : [],
  };
}

/**
 * An instruction-only repo (just a CLAUDE.md/AGENTS.md, no plugin surface) is NOT
 * empty — the scan records `instructions` precisely so it isn't graded F/0 "no
 * loadable surface". Only a dir with NO instruction file AND no surface is empty.
 * (The shared `isEmptyMachine` ignores `instructions`; audit additionally treats
 * an instruction file as a surface.)
 */
export function isEmptyAudit(r: ScanReport): boolean {
  return isEmptyMachine(r) && instructionsOf(r).length === 0;
}

/**
 * The instruction files of a repository that is nothing else, when nothing in
 * any of them is checked: no inline mark, no spec, and no import that failed to
 * resolve. A grade here would be `100` for rules, scripts and paths no check
 * read (#1244), so the audit has none. Empty when something was checked.
 */
function nothingVerified(r: ScanReport): readonly ScanInstructions[] {
  const files = instructionsOf(r);
  return isEmptyMachine(r) &&
    files.every(referencesUnverified) &&
    r.instructionImportsChecked === 0 &&
    headline(r).summed === 100
    ? files
    : [];
}

/**
 * A ring that charged nothing on a machine with no surface checked nothing:
 * n/a, not a `100` the printed Integrity ring would add up to a clean bill.
 */
function notApplicable(c: CategoryScore): CategoryScore {
  return c.score === 100 ? { ...c, score: null } : c;
}

/**
 * The Integrity side when nothing was checked: not measured, like `Evaluated`
 * when no firing was measured, and naming the command that would measure it.
 */
function notMeasuredTruthfulness(
  files: readonly ScanInstructions[],
): CategoryScore {
  return {
    key: "Truthfulness",
    score: null,
    weight: 1,
    notMeasured: true,
    findings: files.map(
      (i) =>
        `nothing declared: the rules, scripts and paths ${i.file} names are unverified · verify them: /adopt-spec`,
    ),
  };
}

/** Every category, for an audit that scored none of them. */
const ALL_CATEGORIES: readonly CategoryKey[] = [
  "Truthfulness",
  "Triggering",
  "Structure",
  "Safety",
  "Tested",
  "Evaluated",
];

/** The audit of a root with no agent files, and why it has no grade. */
function emptyAudit(
  report: ScanReport,
  { hasOtherSetups = false }: AuditScoreOptions,
): UnscoredAudit {
  const none = notScoredOf(report);
  const isElsewhere = none.kind === "no-surface" && hasOtherSetups;
  const notScored = isElsewhere ? { ...none, elsewhere: true as const } : none;
  const findings = isElsewhere ? [] : [notScoredLine(notScored)];
  return unscored(
    notScored,
    ALL_CATEGORIES.map((key) => ({ key, score: null, weight: 1, findings })),
  );
}

/**
 * Bucket a scan report into the six Lighthouse categories as a DIAGNOSTIC
 * breakdown, with the headline `overall` = `100 − Σ(all graded penalties)` (the
 * shared summed model — NOT the average of the rings — so it equals the
 * leaderboard's single health number). The advisory Tested / Evaluated rings and
 * any n/a ring are shown but excluded from the headline — the grade weighting is
 * UNCHANGED by the Tested/Evaluated split.
 */
export function auditScore(
  /** The graded view: an ungraded group's findings never reach a ring. */
  report: GradedView<ScanReport>,
  opts: AuditScoreOptions = {},
): AuditScore {
  if (isEmptyAudit(report)) return emptyAudit(report, opts);
  const unverified = nothingVerified(report);
  if (unverified.length > 0)
    return unscored({ kind: "unverified-instructions" }, [
      notMeasuredTruthfulness(unverified),
      notApplicable(triggering(report)),
      notApplicable(structure(report)),
      safety(report),
      tested(report),
      evaluated(report, opts),
    ]);
  const categories: CategoryScore[] = [
    truthfulness(report),
    triggering(report),
    structure(report),
    safety(report),
    tested(report),
    evaluated(report, opts),
  ];
  // The headline is the SUMMED model (the shared integrity score), NOT the average
  // of the rings — averaging would let a real problem in one category be diluted
  // by clean siblings. The rings above stay a diagnostic breakdown; Tested and
  // Evaluated (both advisory) are never summed in (neither drags the grade).
  // A confident breakage caps the headline (never a ring), so it can never read
  // `A` while a surface is definitively dead (score-core.ts::headline).
  const { overall, cap } = headline(report);
  return {
    overall,
    grade: gradeFor(overall),
    categories,
    empty: false,
    instructionsOnly: isEmptyMachine(report),
    ...(cap.kind === "binds"
      ? { cap: { summed: cap.summed, at: cap.at } }
      : {}),
  };
}

// A 22-cell bar gauge ("ring" in the terminal; the real rings are the HTML).
const BAR_CELLS = 22;

/** A glyph that signals the band at a glance (green/amber/red, no ANSI needed).
 *  `?` is its own glyph: an UNASKED question is not the same as "not applicable"
 *  (`○`) and emphatically not the same as a measured failure (`✗`). */
function bandGlyph(score: number | null, notMeasured: boolean): string {
  if (score === null) return notMeasured ? "?" : "○";
  if (score >= 90) return "●";
  if (score >= 70) return "◑";
  return "✗";
}

/**
 * The number a ring's BAND is read from (glyph, colour, badge): its score,
 * held below the healthy band when the ring has a dead surface. The ring's
 * printed number is its score, unchanged, so the rings still add up.
 */
export function ringBandScore(c: Readonly<CategoryScore>): number | null {
  if (c.score === null) return null;
  return c.deadSurface === true
    ? Math.min(c.score, CONFIDENT_BREAKAGE_CAP)
    : c.score;
}

/**
 * The fields of a score the ring arithmetic reads: enough to check a stored
 * report parsed from JSON, without the rest of {@link AuditScore}.
 */
export interface RingTotals {
  /** Null when nothing was scored: there is no headline for the rings to reach. */
  readonly overall: number | null;
  readonly cap?: { readonly summed: number; readonly at: number };
  readonly categories: readonly {
    readonly key: string;
    readonly score: number | null;
    readonly advisory?: boolean;
  }[];
}

/**
 * What the graded rings charge together: `100 − Σ(100 − score)` over the
 * graded rings (an n/a ring charges nothing), floored at 0.
 */
export function gradedRingSum(s: RingTotals): number {
  const charged = s.categories
    .filter((c) => c.advisory !== true && GRADED_RINGS.some((k) => k === c.key))
    .reduce((n, c) => n + (100 - (c.score ?? 100)), 0);
  return Math.max(0, 100 - charged);
}

/**
 * The rings add up to the grade: their sum is the headline, or, when the
 * confident-breakage cap binds, the sum the cap replaced. A stored cap must be
 * one the engine can write: at {@link CONFIDENT_BREAKAGE_CAP}, below the sum it
 * replaced. Read from the JSON alone, so a stored report can be checked without
 * the repository it graded.
 */
export function ringsAddUp(s: RingTotals): boolean {
  if (s.overall === null) return s.cap === undefined;
  const sum = gradedRingSum(s);
  if (s.cap === undefined) return sum === s.overall;
  return (
    s.cap.at === CONFIDENT_BREAKAGE_CAP &&
    s.cap.summed > s.cap.at &&
    sum === s.cap.summed &&
    s.overall === s.cap.at
  );
}

/** The fields of a ring that grouping it into a printed ring reads. */
export interface RingLike {
  readonly key: string;
  readonly score: number | null;
  readonly advisory?: boolean;
  readonly deadSurface?: true;
  readonly notMeasured?: boolean;
}

/**
 * A printed ring ({@link PRINTED_RINGS}) with its number. A graded one reads
 * `100 − Σ` its rings' charges, floored at 0, so the printed rows add up to the
 * headline the way the six rings do; `charged` is that sum before the floor,
 * which is what the grade line prints. Tests & evals has no number of its own: it
 * is read from its rings.
 */
export type PrintedRingScore<C extends RingLike = CategoryScore> =
  | {
      readonly label: PrintedGradedLabel;
      readonly advisory: false;
      /** The rings it groups that the score carries, in print order. */
      readonly members: readonly C[];
      /** `null` only when every ring it groups is `null`. */
      readonly score: number | null;
      readonly charged: number;
      readonly deadSurface: boolean;
    }
  | {
      readonly label: Extract<
        PrintedRing,
        { readonly advisory: true }
      >["label"];
      readonly advisory: true;
      readonly members: readonly C[];
    };

/**
 * The rings grouped as a person reads them, in print order. A printed ring
 * none of whose rings the list carries is left out, so a renderer handed only
 * the graded rings prints no Tests & evals row. Works on a stored report's rings
 * too (a key is any string there).
 */
export function printedRings<C extends RingLike>(
  categories: readonly C[],
): readonly PrintedRingScore<C>[] {
  return PRINTED_RINGS.flatMap((p): readonly PrintedRingScore<C>[] => {
    const members = p.keys.flatMap((k) =>
      categories.filter((c) => c.key === k),
    );
    if (members.length === 0) return [];
    if (p.advisory) return [{ label: p.label, advisory: true, members }];
    const charged = members.reduce((n, c) => n + (100 - (c.score ?? 100)), 0);
    const allNull = members.every((c) => c.score === null);
    return [
      {
        label: p.label,
        advisory: false,
        members,
        score: allNull ? null : Math.max(0, 100 - charged),
        charged,
        deadSurface: members.some((c) => c.deadSurface === true),
      },
    ];
  });
}

/**
 * The number a printed ring's BAND is read from: its own number, held below
 * the healthy band when one of its rings has a dead surface — the rule
 * {@link ringBandScore} applies to one ring.
 */
export function printedBandScore(
  p: Extract<PrintedRingScore<RingLike>, { readonly advisory: false }>,
): number | null {
  if (p.score === null) return null;
  return p.deadSurface ? Math.min(p.score, CONFIDENT_BREAKAGE_CAP) : p.score;
}

/** The graded printed rings of a list, typed as such. */
export function printedGraded<C extends RingLike>(
  categories: readonly C[],
): readonly Extract<PrintedRingScore<C>, { readonly advisory: false }>[] {
  return printedRings(categories).flatMap((p) => (p.advisory ? [] : [p]));
}

/**
 * The line under the grade that shows its arithmetic, from the printed rings
 * in print order: `= 100 − 18 Integrity − 10 Safety`, each term
 * the SUM of its rings' charges. Says when the cap applied and when the sum
 * floored at 0; `null` at 100 and for an empty machine. Built from
 * `categories` + `cap`, so any renderer of the JSON can print the same line.
 */
export function gradeDerivation(s: AuditScore): string | null {
  if (s.grade === null) return null;
  const graded = printedGraded(
    s.categories.filter(
      (c) => c.advisory !== true && GRADED_RINGS.some((k) => k === c.key),
    ),
  );
  return derivationLine(
    graded.map((p) => ({ ring: p.label, points: p.charged })),
    s.cap === undefined
      ? undefined
      : {
          ...s.cap,
          deadIn: graded.filter((p) => p.deadSurface).map((p) => p.label),
        },
  );
}

function bar(score: number | null): string {
  // The number column already says "n/a" or "not measured": print it once.
  if (score === null) return "";
  const filled = Math.round((score / 100) * BAR_CELLS);
  return "█".repeat(filled) + "░".repeat(BAR_CELLS - filled);
}

/**
 * The ring's number as the reader sees it — THREE distinct labels, never two.
 * A measured `0` and an unasked question are different facts and must not render
 * the same; `n/a` (nothing to assess) is a third, also distinct.
 */
export function categoryScoreLabel(c: CategoryScore): string {
  if (c.score !== null) return String(c.score);
  return c.notMeasured ? "not measured" : "n/a";
}

/** The band a number falls in, as a colour. */
export function bandTone(score: number | null): Tone {
  if (score === null) return "muted";
  if (score >= 90) return "good";
  return score >= 70 ? "warn" : "bad";
}

/** A ring's findings: the ungrouped ones one per line, then each group as a block. */
function ringFindingLines(c: CategoryScore, paint: Paint): readonly string[] {
  const grouped = new Set((c.groups ?? []).map(groupLine));
  return [
    ...c.findings.filter((f) => !grouped.has(f)).map((f) => `       └ ${f}`),
    ...(c.groups ?? []).flatMap((g) => [
      "",
      ...groupBlock(g, { indent: "       ", mark: "⚠", tone: "warn", paint }),
    ]),
    ...(c.groups === undefined ? [] : [""]),
  ];
}

/** A ring's number, or the word that stands in for one: `n/a` or `not measured`. */
function rowNumber(score: number | null, notMeasured: boolean): string {
  if (score !== null) return String(score);
  return notMeasured ? "not measured" : "n/a";
}

/**
 * The name column of an `audit --verbose` row. A row names a graded printed
 * ring or an advisory ring key (the advisory group's own label is a header
 * line, not a row); `audit-score.test.ts` holds every such name to this width
 * with a space to spare, so a renamed ring cannot push its number out of line.
 */
export const VERBOSE_NAME_WIDTH = 13;

/** One row: glyph, name, number, bar (none when unscored: the number says it). */
function row(
  o: {
    readonly name: string;
    readonly score: number | null;
    readonly band: number | null;
    readonly notMeasured: boolean;
    readonly indent: string;
    /** An advisory ring: muted, never a red or green band, since it grades nothing. */
    readonly advisory: boolean;
  },
  paint: Paint,
): string {
  const band = o.advisory ? null : o.band;
  const tone = o.advisory ? "muted" : bandTone(band);
  const label = o.name.padEnd(VERBOSE_NAME_WIDTH);
  const num = rowNumber(o.score, o.notMeasured).padStart(4);
  const cells = o.score === null ? "" : `  ${paint(tone, bar(o.score))}`;
  return `${o.indent}${paint(tone, bandGlyph(band, o.notMeasured))} ${label} ${num}${cells}`;
}

/** Tests & evals: a muted header, then each advisory ring as a muted row with its findings. */
function coverageLines(
  p: Extract<PrintedRingScore, { readonly advisory: true }>,
  paint: Paint,
): readonly string[] {
  const header = `${p.label} · doesn't change your grade`;
  return [
    `  ${paint("muted", header)}`,
    ...p.members.flatMap((c) => [
      row(
        {
          name: c.key,
          score: c.score,
          band: null,
          notMeasured: c.notMeasured === true,
          indent: "    ",
          advisory: true,
        },
        paint,
      ),
      ...ringFindingLines(c, paint),
    ]),
  ];
}

/**
 * One printed ring and everything under it: a graded ring's row and every
 * finding of the rings it groups; Tests & evals as a header with its rings under it.
 */
function printedRingLines(
  p: PrintedRingScore,
  paint: Paint,
): readonly string[] {
  if (p.advisory) return coverageLines(p, paint);
  const head = row(
    {
      name: p.label,
      score: p.score,
      band: printedBandScore(p),
      notMeasured: false,
      indent: "  ",
      advisory: false,
    },
    paint,
  );
  return [head, ...p.members.flatMap((c) => ringFindingLines(c, paint))];
}

/** The headline line: the grade and its number, or that there is none. */
function healthLine(s: AuditScore): string {
  if (s.grade === null)
    return `Harness health: not scored: ${notScoredLine(s.notScored)}`;
  const head = `Harness health: ${s.grade} (${String(s.overall)}/100)`;
  return s.instructionsOnly ? `${head} (${INSTRUCTIONS_ONLY_NOTE})` : head;
}

/** What an instructions-only grade is about, said wherever the grade is. */
export const INSTRUCTIONS_ONLY_NOTE =
  "instructions only: no skill, agent or command was read. If this repo " +
  "ships them somewhere this tool did not look, the grade is about the " +
  "instruction file alone.";

/**
 * Every printed ring with every finding under it, then the grade and its
 * arithmetic: the rings block of `audit --verbose`, and what the site's
 * terminal excerpt is cut from.
 */
export function formatAuditScore(s: AuditScore, paint: Paint = plain): string {
  const lines: string[] = ["Harness audit", ""];
  for (const p of printedRings(s.categories)) {
    lines.push(...printedRingLines(p, paint));
  }
  lines.push("", healthLine(s));
  const derivation = gradeDerivation(s);
  if (derivation !== null) lines.push(`  ${derivation}`);
  return lines.join("\n");
}
