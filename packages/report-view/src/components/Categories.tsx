import { ChevronRight } from "lucide-react";
import type { CategoryScore, FindingGroup } from "../schema";
import {
  categoryScoreLabel,
  findingCount,
  isUncharged,
  noteCount,
} from "../schema";
import { ringBand, TEXT, type Band } from "../lib/band";
import { cn } from "../lib/utils";
import { printedGroups, type GradedGroup } from "../lib/printed";
import { Ring } from "./Ring";

/** The scorer's stable suffix on a finding that costs no points. */
const ADVISORY_SUFFIX = "(advisory)";

/** A single revealed finding, rendered as plain prose. The scorer's stable
 *  "(advisory)" suffix is stripped for display and signalled separately. We do NOT
 *  try to reverse-map the prose back to an explainer slug — a finding carries no
 *  detector in the wire shape, and pattern-matching sentences to guess one is
 *  fragile; the explainer links live on the fix cards, which carry a real detector. */
export function FindingText({
  text,
  advisory,
}: {
  text: string;
  advisory: boolean;
}) {
  const clean = text.endsWith(ADVISORY_SUFFIX)
    ? text.slice(0, -ADVISORY_SUFFIX.length).trimEnd()
    : text;
  return (
    <span>
      <span>{clean}</span>
      {advisory && (
        <span className="text-na-ink"> · doesn't change your grade</span>
      )}
    </span>
  );
}

/**
 * A category's findings, graded ones (they cost points) first. A ring with no
 * number charges nothing, so its lines (why it is not scored) read as not
 * changing the grade, the same way `findingCount` counts none of them.
 */
export function orderedFindings(
  c: CategoryScore,
): { text: string; advisory: boolean }[] {
  const all = c.findings.map((f) => ({
    text: f,
    advisory: isUncharged(c, f) || f.endsWith(ADVISORY_SUFFIX),
  }));
  return [...all.filter((f) => !f.advisory), ...all.filter((f) => f.advisory)];
}

function bandOf(c: CategoryScore): Band {
  return ringBand(c);
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/**
 * What sits under a ring's name: "not scored", how many findings cost points,
 * how many notes cost nothing when no finding does, or "clean".
 */
function caption(score: number | null, members: readonly CategoryScore[]) {
  if (score === null) return "not scored";
  const total = (count: (c: CategoryScore) => number) =>
    members.reduce((sum, c) => sum + count(c), 0);
  const findings = total(findingCount);
  if (findings > 0) return plural(findings, "finding");
  const notes = total(noteCount);
  return notes > 0 ? plural(notes, "note") : "clean";
}

/** One ring in the strip: a number (or its stand-in), a name, a caption. */
function RingItem({
  name,
  value,
  score,
  tone,
  advisory,
  note,
}: {
  name: string;
  value: string;
  score: number | null;
  tone: Band;
  advisory: boolean;
  note: string;
}) {
  return (
    <li className="flex min-w-0 flex-1 flex-col items-center text-center">
      <Ring
        score={score}
        advisory={advisory}
        tone={tone}
        label={`${name}: ${value}${advisory ? ", doesn't change your grade" : ""}`}
      >
        <span
          className={cn(
            "font-display font-semibold leading-none tabular-nums",
            score !== null
              ? "text-[26px] tracking-tight"
              : "max-w-[8ch] text-sm",
            TEXT[tone],
          )}
        >
          {value}
        </span>
      </Ring>
      <span className="mt-2.5 font-display text-base font-semibold leading-tight">
        {name}
      </span>
      <span className="mt-0.5 text-sm leading-snug text-foreground-soft">
        {note}
      </span>
    </li>
  );
}

/** A graded printed ring: its number is 100 minus what its rings charge. */
function GroupRing({ g }: { g: GradedGroup }) {
  return (
    <RingItem
      name={g.label}
      value={g.score === null ? "n/a" : String(g.score)}
      score={g.score}
      tone={g.band}
      advisory={false}
      note={caption(g.score, g.members)}
    />
  );
}

/** One ring of the advisory group, shown on its own and never graded. */
function MemberRing({ c }: { c: CategoryScore }) {
  return (
    <RingItem
      name={c.key}
      value={categoryScoreLabel(c)}
      score={c.score}
      tone={bandOf(c)}
      advisory
      note={caption(c.score, [c])}
    />
  );
}

/**
 * The category strip: one solid ring per graded printed ring (Integrity, Safety),
 * then the Tests & evals rings dashed and set apart under their own caption, because
 * they never move the grade.
 */
export function CategoryRings({
  categories,
}: {
  categories: readonly CategoryScore[];
}) {
  const groups = printedGroups(categories);
  const graded = groups.flatMap((g) => (g.advisory ? [] : [g]));
  const advisory = groups.flatMap((g) => (g.advisory ? [g] : []));
  return (
    <div className="flex flex-col gap-7 @min-[40rem]:flex-row @min-[40rem]:gap-0">
      <ul
        aria-label="Graded categories"
        className="grid grid-cols-2 gap-x-2.5 gap-y-7 @min-[40rem]:flex @min-[40rem]:flex-1 @min-[40rem]:gap-3"
      >
        {graded.map((g) => (
          <GroupRing key={g.label} g={g} />
        ))}
      </ul>
      {advisory.map((g) => (
        <div
          key={g.label}
          className="border-t border-border pt-5 @min-[40rem]:ml-3 @min-[40rem]:flex-1 @min-[40rem]:border-l @min-[40rem]:border-t-0 @min-[40rem]:pl-3 @min-[40rem]:pt-0"
        >
          <p className="mb-4 text-center text-sm text-muted-foreground">
            {g.label} · doesn't change your grade
          </p>
          <ul
            aria-label="Advisory categories"
            className="grid grid-cols-2 gap-x-2.5 gap-y-7 @min-[40rem]:flex @min-[40rem]:gap-3"
          >
            {g.members.map((c) => (
              <MemberRing key={c.key} c={c} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** The units a note only counts: each cause, its fix, and who has it. */
function NotedUnits({ groups }: { groups: readonly FindingGroup[] }) {
  if (groups.length === 0) return null;
  const units = groups.reduce((sum, g) => sum + g.names.length, 0);
  return (
    <details className="group mt-2">
      <summary className="flex cursor-pointer list-none items-center gap-1 text-[15px] text-foreground-soft hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="size-3.5 shrink-0 transition-transform group-open:rotate-90"
        />
        Show the {units} by name
      </summary>
      <ul className="mt-2 space-y-3 text-[15px] leading-relaxed">
        {groups.map((g) => (
          <li key={JSON.stringify([g.problem, g.edit, g.harnesses])}>
            <p>{g.problem}</p>
            <p className="break-words text-foreground-soft">
              To close it: {g.edit}
            </p>
            <p className="break-words font-mono text-[13px] text-muted-foreground">
              {g.names.join(", ")}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * The words behind the rings: every printed ring's findings, in full, at
 * reading size, its rings' findings together under its one name. `exclude` drops findings shown elsewhere (the Safety findings listed
 * under "Do these first"), so no sentence is printed twice; a category whose
 * findings all moved there keeps its row and points to them, so it never
 * vanishes from the list.
 */
export function FlaggedList({
  categories,
  exclude,
}: {
  categories: readonly CategoryScore[];
  exclude: ReadonlySet<string>;
}) {
  const rows = printedGroups(categories)
    .map((g) => {
      const all = g.members.flatMap(orderedFindings);
      return {
        g,
        all,
        findings: all.filter((f) => !exclude.has(f.text)),
      };
    })
    .filter((r) => r.all.length > 0);
  if (rows.length === 0) return null;
  return (
    <div className="mt-12">
      <h3 className="mb-2 font-display text-xl font-semibold">
        What was flagged
      </h3>
      <dl>
        {rows.map(({ g, findings }) => (
          <div
            key={g.label}
            className="grid gap-x-8 gap-y-1 border-t border-border py-4 @min-[40rem]:grid-cols-[10rem_1fr]"
          >
            <dt
              className={cn(
                "font-display text-base font-semibold",
                TEXT[g.advisory ? "na" : g.band],
              )}
            >
              {g.label}
            </dt>
            <dd className="min-w-0">
              {findings.length === 0 ? (
                <p className="text-base text-muted-foreground">
                  Listed under “Do these first” below.
                </p>
              ) : (
                <ul className="space-y-1.5 text-base leading-relaxed">
                  {findings.map((f) => (
                    <li key={f.text}>
                      <FindingText text={f.text} advisory={f.advisory} />
                    </li>
                  ))}
                </ul>
              )}
              <NotedUnits
                groups={g.members.flatMap((c) => c.advisoryGroups ?? [])}
              />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
