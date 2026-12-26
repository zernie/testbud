/**
 * "Fix first": every fix an audit holds, as slots, and the few a person sees
 * first. A slot is one finding group (what is wrong, the edit, the units it
 * names); a graded row with no group of its own is one slot read from its
 * label, so every row the grade charges owns at least one slot. The slots not
 * shown are counted, never dropped: `shown.length + more` is every slot.
 *
 * A slot names where its finding is written and the rule that found it only
 * when the finding carries them (`audit-fix-source.ts`).
 *
 * Pure: the scan, its score and the rule set in, slots out. The first screen
 * (`audit-first-screen.ts`) renders them.
 */
import { uncheckedHooksFinding } from "./audit-wiring-claim.js";
import { sortBy, unique, uniqueBy } from "remeda";
import type { AuditReport } from "./audit-report.js";
import { unknownFoldersFinding } from "./audit-score.js";
import { groupFindings, type NamedFinding } from "./core/finding-groups.js";
import {
  deadToolBrief,
  termBrief,
  trifectaBrief,
  type Brief,
} from "./audit-fix-brief.js";
import {
  fromFinding,
  importBodies,
  matcherBodies,
  ruleOf,
  type FixScan,
  type RuleIds,
  type RuleOwner,
  type SlotBody,
} from "./audit-fix-source.js";
import type { GradedView } from "./core/apply-rules.js";
import type { ScanReport } from "./scan.js";
import { explainScore, type ScoreExplanation } from "./score-explainer.js";
import {
  deductionLine,
  GRADED_RINGS,
  PRINTED_GRADED_RINGS,
  reportDeductions,
  ringDeductions,
  type Deduction,
  type DeductionId,
  type PrintedGradedLabel,
} from "./score-core.js";

/** How many fixes the first screen shows before it counts the rest. */
export const FIX_FIRST_SHOWN = 3;

/** A body of words alone whose brief is its own text: nothing shorter is known. */
const asIs = (b: Pick<SlotBody, "problem" | "edit" | "names">): SlotBody => ({
  ...b,
  brief: b,
  source: { kind: "words" },
});

/**
 * One thing to fix. A `graded` slot belongs to a row the grade charges and
 * reads under its printed ring; a `note` moves no grade.
 */
export type FixSlot =
  | (SlotBody & {
      readonly kind: "graded";
      readonly ring: PrintedGradedLabel;
      readonly deduction: DeductionId;
    })
  | (SlotBody & { readonly kind: "note" });

type TrifectaFinding = ScanReport["trifectaFindings"][number];

/** A trifecta finding's row: the session's (inherited or fenced) or the units'. */
export const sessionCause = (t: TrifectaFinding): boolean =>
  t.finding.cause === "session" || t.finding.cause === "fence";

/** The key two findings share when they say the same problem and edit. */
const sayKey = (t: TrifectaFinding): string =>
  JSON.stringify([t.finding.problem, t.finding.edit]);

/** The trifecta findings of one row, grouped by problem and edit. */
function trifectaBodies(
  r: GradedView<ScanReport>,
  session: boolean,
  rule: RuleOwner,
): readonly SlotBody[] {
  const row = r.trifectaFindings.filter((t) => sessionCause(t) === session);
  return uniqueBy(row, sayKey).map((first) => {
    const members = uniqueBy(
      row.filter((t) => sayKey(t) === sayKey(first)),
      (t) => t.name,
    );
    const names = members.map((t) => t.name);
    const { problem, edit, fix, legs } = first.finding;
    const kinds = members.map((t) => t.kind);
    return {
      problem,
      edit,
      names,
      brief: trifectaBrief({ names, kinds, fix, legs, edit }),
      source: fromFinding(null, rule),
    };
  });
}

/**
 * The brief of a dead tool name's explanation: the agent's own issue, found by
 * identity (its agent's name and the issue's message are the explanation's
 * surface and cause), said by `deadToolBrief`.
 */
function deadToolBriefOf(
  r: GradedView<ScanReport>,
  e: ScoreExplanation,
): Brief | null {
  const agent = r.agents.find((a) => a.name === e.surface);
  const issue = agent?.toolIssues.find((t) => t.message === e.cause);
  return issue === undefined ? null : deadToolBrief(e.surface, issue);
}

/** A row's explanations, when they name every finding it counts. */
function explainedBodies(
  r: GradedView<ScanReport>,
  id: DeductionId,
): readonly SlotBody[] {
  return explainScore(r)
    .filter((e) => e.deduction === id)
    .map((e) => {
      const body = {
        ...asIs({ problem: e.cause, edit: e.fix, names: [e.surface] }),
        source: fromFinding(null, { kind: "rule", id: e.detector }),
      };
      const brief = id === "dead-tool" ? deadToolBriefOf(r, e) : null;
      return brief === null ? body : { ...body, brief };
    });
}

/** A row's own groups, by where its findings are itemised. */
function groupBodies(
  d: Deduction,
  r: FixScan,
  rules: RuleIds,
): readonly SlotBody[] {
  const rule: RuleOwner =
    d.detector === undefined ? { kind: "none" } : ruleOf(rules, d.detector);
  switch (d.id) {
    case "trifecta-unit":
    case "trifecta-session":
      return trifectaBodies(r, d.id === "trifecta-session", rule);
    case "dead-matcher":
      return matcherBodies(r, rule);
    case "import":
      return importBodies(r, rule);
    default:
      return explainedBodies(r, d.id);
  }
}

/** A graded row's slots: its groups, or its label when nothing names its findings. */
function rowBodies(
  d: Deduction,
  r: FixScan,
  rules: RuleIds,
): readonly SlotBody[] {
  const bodies = groupBodies(d, r, rules);
  return bodies.length > 0
    ? bodies
    : [asIs({ problem: deductionLine(d), edit: null, names: [] })];
}

/** Where a row sits in the headline's order (`reportDeductions`). */
const rankOf = (r: GradedView<ScanReport>): ReadonlyMap<DeductionId, number> =>
  new Map(reportDeductions(r).map((d, i) => [d.id, i] as const));

/**
 * The charged rows, each with the printed ring it reads under: a row that
 * caps the grade first, then the headline's order.
 */
function chargedRows(
  r: GradedView<ScanReport>,
): readonly { readonly ring: PrintedGradedLabel; readonly d: Deduction }[] {
  const rings = ringDeductions(r);
  const rank = rankOf(r);
  const rows = sortBy(
    PRINTED_GRADED_RINGS.flatMap((p) =>
      p.keys.flatMap((k) =>
        rings[k].filter((d) => d.n > 0).map((d) => ({ ring: p.label, d })),
      ),
    ),
    (x) => rank.get(x.d.id) ?? 0,
  );
  return [...rows.filter((x) => x.d.caps), ...rows.filter((x) => !x.d.caps)];
}

/** Named items grouped by problem, as notes with no edit. */
function grouped(
  items: readonly Omit<NamedFinding, "edit">[],
): readonly SlotBody[] {
  return groupFindings(items.map((i) => ({ ...i, edit: "" }))).map((g) =>
    asIs({ problem: g.problem, edit: null, names: g.names }),
  );
}

type VocabularyNote = ScanReport["vocabularyNotes"][number];

/**
 * The notes about one tool name, grouped by message: the agents that list it
 * are the names, and the brief says the name and its replacement in plain
 * words. A note with no tool of its own (a hook event, a group of conditional
 * tools) keeps its message.
 */
function vocabularyBodies(
  notes: readonly VocabularyNote[],
): readonly SlotBody[] {
  return uniqueBy(notes, (n) => n.message).map((first) => {
    const same = notes.filter((n) => n.message === first.message);
    const names = unique(same.map((n) => n.where));
    const body = asIs({ problem: first.message, edit: null, names });
    if (first.term === undefined) return body;
    const units = unique(same.map((n) => n.term?.unit ?? n.where));
    return { ...body, brief: termBrief({ term: first.term, units }) };
  });
}

/** The scan's ungraded notes: unvouched names, delegation risks, long descriptions. */
function scanNotes(r: GradedView<ScanReport>): readonly SlotBody[] {
  return [
    ...vocabularyBodies(r.vocabularyNotes),
    ...grouped(
      r.delegationRisks.map((d) => ({
        name: d.finding.name,
        problem: d.finding.message,
        harnesses: d.harnesses,
      })),
    ),
    ...grouped(
      r.descriptionBudgetIssues.map((i) => ({
        name: i.name,
        problem: i.message,
        harnesses: i.harnesses,
      })),
    ),
  ];
}

/**
 * Notes that move no grade: the scan's, then each graded ring's advisories,
 * but for the ones the lines under the rings already say.
 */
function noteBodies(
  r: GradedView<ScanReport>,
  score: AuditReport["score"],
): readonly SlotBody[] {
  const saidAbove = [uncheckedHooksFinding(r), unknownFoldersFinding(r)];
  const advisories = score.categories
    .filter((c) => GRADED_RINGS.some((k) => k === c.key))
    .flatMap((c) => c.advisoryFindings ?? [])
    .filter((problem) => !saidAbove.includes(problem))
    .map((problem) => asIs({ problem, edit: null, names: [] }));
  return [...scanNotes(r), ...advisories];
}

/**
 * Every fix the report holds, once each: the graded rows' slots first (a row
 * that caps the grade before one that does not, then the headline order),
 * then the notes. Two slots saying the same problem and edit at the same
 * place are one; the same words in two files are two.
 */
export function fixSlots(
  r: FixScan,
  score: AuditReport["score"],
  rules: RuleIds,
): readonly FixSlot[] {
  const graded = chargedRows(r).flatMap(({ ring, d }) =>
    rowBodies(d, r, rules).map(
      (b): FixSlot => ({ kind: "graded", ring, deduction: d.id, ...b }),
    ),
  );
  const notes = noteBodies(r, score).map(
    (b): FixSlot => ({ kind: "note", ...b }),
  );
  return uniqueBy([...graded, ...notes], (s) =>
    JSON.stringify([s.problem, s.edit, s.source]),
  );
}

/** The fixes shown first, and how many are left for the footer to count. */
export interface FixFirst {
  readonly shown: readonly FixSlot[];
  readonly more: number;
}

/**
 * The fixes shown first: one per graded row, in order, so one row with many
 * findings cannot fill the screen; then notes into the slots left. Everything
 * else is counted, never dropped: `shown.length + more` is every slot.
 */
export function fixFirst(
  slots: readonly FixSlot[],
  n: number = FIX_FIRST_SHOWN,
): FixFirst {
  const perRow = uniqueBy(
    slots.filter((s) => s.kind === "graded"),
    (s) => (s.kind === "graded" ? s.deduction : s.kind),
  ).slice(0, n);
  const notes = slots
    .filter((s) => s.kind === "note")
    .slice(0, n - perRow.length);
  const shown = [...perRow, ...notes];
  return { shown, more: slots.length - shown.length };
}
