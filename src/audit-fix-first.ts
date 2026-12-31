/**
 * "Fix first": every fix an audit holds, as slots, and the few a person sees
 * first. A slot is one finding group (what is wrong, the edit, the units it
 * names); every row the grade charges is read from the findings it charges for,
 * so each owns at least one slot. The slots not shown are counted, never
 * dropped: `shown.length + more` is every slot.
 *
 * Pure: the scan and its score in, slots out. The first screen
 * (`audit-first-screen.ts`) renders them.
 */
import { uncheckedHooksFinding } from "./audit-wiring-claim.js";
import { sortBy, unique, uniqueBy } from "remeda";
import type { AuditReport } from "./audit-report.js";
import { unknownFoldersFinding, unscoredTrifectaLines } from "./audit-score.js";
import { groupFindings, type NamedFinding } from "./core/finding-groups.js";
import { termBrief, trifectaBrief } from "./audit-fix-brief.js";
import { findingBody, type SlotBody } from "./audit-fix-source.js";
import type { GradedView } from "./core/apply-rules.js";
import type { ScanReport } from "./scan.js";
import {
  GRADED_RINGS,
  PRINTED_GRADED_RINGS,
  reportDeductions,
  ringDeductions,
  type Deduction,
  type PrintedGradedLabel,
} from "./score-core.js";
import {
  installedSkillsLine,
  trifectaRule,
  unaskedTrifecta,
} from "./score-report.js";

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
      /** The row's price. */
      readonly deduction: string;
    })
  | (SlotBody & { readonly kind: "note" });

type TrifectaFinding = ScanReport["trifectaFindings"][number];

/** The key two findings share when they say the same problem and edit. */
const sayKey = (t: TrifectaFinding): string =>
  JSON.stringify([t.finding.problem, t.finding.edit]);

/** The units that can leak data unasked, grouped by problem and edit: free, so notes. */
function trifectaBodies(r: GradedView<ScanReport>): readonly SlotBody[] {
  const row = unaskedTrifecta(r);
  const rule = trifectaRule(r);
  if (rule === undefined) return [];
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
      source: { kind: "finding", at: null, rule },
    };
  });
}

/** Where a row sits in the headline's order (`reportDeductions`). */
const rankOf = (r: GradedView<ScanReport>): ReadonlyMap<string, number> =>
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
      p.keys.flatMap((k) => rings[k].map((d) => ({ ring: p.label, d }))),
    ),
    (x) => rank.get(x.d.id) ?? 0,
  );
  return [...rows.filter((x) => x.d.caps), ...rows.filter((x) => !x.d.caps)];
}

/** Named items grouped by problem, as notes with no edit. */
function grouped(
  items: readonly Omit<NamedFinding, "edit">[],
): readonly SlotBody[] {
  return groupFindings(items.map((i) => ({ ...i, edit: null }))).map(
    ({ problem, edit, names }) => asIs({ problem, edit, names }),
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

/**
 * The scan's ungraded notes: unvouched names, delegation risks, long
 * descriptions. An event testbud does not know has no edit to offer, so a line
 * under the rings says it instead (`underRingLines`).
 */
function scanNotes(r: GradedView<ScanReport>): readonly SlotBody[] {
  return [
    ...vocabularyBodies(
      r.vocabularyNotes.filter((n) => n.unknownEvent === undefined),
    ),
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
 * but for the ones the lines under the rings already say and the one that asks
 * for nothing (skills graded in their own package). A unit that could leak data
 * unasked comes first, with its edit; one that could only if the session allows
 * it is said above: a repository with nothing but the harness's defaults has
 * nothing to fix first.
 */
function noteBodies(
  r: GradedView<ScanReport>,
  score: AuditReport["score"],
): readonly SlotBody[] {
  const saidAbove = [
    uncheckedHooksFinding(r),
    unknownFoldersFinding(r),
    ...unscoredTrifectaLines(r),
  ];
  // Where a skill is graded, not something to fix: `--verbose` says it.
  const notAFix = installedSkillsLine(r);
  const advisories = score.categories
    .filter((c) => GRADED_RINGS.some((k) => k === c.key))
    .flatMap((c) => c.advisoryFindings ?? [])
    .filter((problem) => !saidAbove.includes(problem))
    .filter((problem) => !notAFix.includes(problem))
    .map((problem) => asIs({ problem, edit: null, names: [] }));
  return [...trifectaBodies(r), ...scanNotes(r), ...advisories];
}

/**
 * Every fix the report holds, once each: the graded rows' slots first (a row
 * that caps the grade before one that does not, then the headline order),
 * then the notes. Two slots saying the same problem and edit at the same
 * place are one; the same words in two files are two.
 */
export function fixSlots(
  r: GradedView<ScanReport>,
  score: AuditReport["score"],
): readonly FixSlot[] {
  const graded = chargedRows(r).flatMap(({ ring, d }) =>
    d.found.map(
      (f): FixSlot => ({
        kind: "graded",
        ring,
        deduction: d.id,
        ...findingBody(f),
      }),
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
