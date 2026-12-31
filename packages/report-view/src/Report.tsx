import { entryLabel } from "./lib/entry-label";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { CheckCircle2, ChevronRight, Copy, Check, Info } from "lucide-react";
import type {
  AuditReport,
  AuditedHarness,
  ContextCostReport,
  NotCounted,
  Recommendation,
  RuleFinding,
  RuleResult,
  SkippedFile,
  UngradedGroup,
} from "./schema";
import { Badge } from "./components/ui/badge";
import { Band } from "./components/Band";
import { Hero } from "./components/Hero";
import {
  CategoryRings,
  FlaggedList,
  orderedFindings,
} from "./components/Categories";
import { Adoptability } from "./components/Adoptability";
import { Adopt } from "./components/Adopt";
import { RuleInventory } from "./components/RuleInventory";
import { Observations } from "./components/Observations";
import { AlwaysLoaded } from "./components/AlwaysLoaded";
import { Setups } from "./components/Setups";
import { ringBand, type Band as Tone, TEXT } from "./lib/band";
import { printedGroups, type PrintedGroup } from "./lib/printed";
import { cn } from "./lib/utils";

/** The audit checks that have a dedicated explainer page at testbud.dev/checks/<slug>/.
 *  Mirrors the slugs in site/src/checks/checks.ts — a finding whose detector is here
 *  links to its plain-language page. ABSOLUTE url so the link also works from the CLI's
 *  local HTML report (opened as a file://), not just the hosted site. */
const CHECK_PAGE_SLUGS: ReadonlySet<string> = new Set([
  "lethal-trifecta",
  "subagent-tool-contract",
  "mcp-tool-resolves",
  "hook-events",
  "hook-script-exists",
  "description-overlap",
  "skill-frontmatter",
  "subagent-frontmatter",
]);

function checkUrl(slug: string): string {
  return `https://testbud.dev/checks/${slug}/`;
}

/** Render a check slug as a link to its explainer page when one exists, else plain. */
function CheckLink({
  slug,
  children,
  className,
}: {
  slug: string;
  children: ReactNode;
  className?: string;
}) {
  if (!CHECK_PAGE_SLUGS.has(slug))
    return <span className={className}>{children}</span>;
  return (
    <a
      href={checkUrl(slug)}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "underline decoration-dotted underline-offset-2",
        className,
      )}
    >
      {children}
    </a>
  );
}

/** The harnesses a fact holds for, named only when the report was read under
 * another one it does not hold for; `null` otherwise. */
function heldFor(
  item: { harnesses: readonly string[] },
  read: readonly AuditedHarness[],
): string | null {
  return item.harnesses.length === read.length
    ? null
    : item.harnesses.join(", ");
}

/** The last path segment — the audited dir reads as a plugin name, not a path. */
function basename(dir: string): string {
  const parts = dir.replace(/[/\\]+$/, "").split(/[/\\]/);
  return parts[parts.length - 1] || dir;
}

/** A finding that costs points and has no auto-fix, with the ring it is in. */
interface ReviewItem {
  readonly text: string;
  readonly ring: string;
  readonly tone: Tone;
  /** The page that explains it, when its ring has one check only. */
  readonly explainer: string | null;
}

/** One printed ring's charged findings as review items. */
function chargedItems(g: PrintedGroup): readonly ReviewItem[] {
  if (g.advisory) return [];
  return g.members.flatMap((c) =>
    orderedFindings(c)
      .filter((f) => !f.advisory)
      .map((f) => ({
        text: f.text,
        ring: g.label,
        tone: ringBand(c),
        explainer: c.key === "Safety" ? "lethal-trifecta" : null,
      })),
  );
}

/**
 * The charged findings no fix card covers, the headline's own first. Safety
 * findings never have a card (a data leak is a design call, not a typo). A
 * finding of another ring may be on one, under other words, so those are listed
 * only when the report has no card at all: then each of them has none.
 */
function reviewItems({
  score,
  verdict,
  recommendations,
}: AuditReport): readonly ReviewItem[] {
  const all = printedGroups(score.categories)
    .flatMap(chargedItems)
    .filter((i) => recommendations.length === 0 || i.explainer !== null);
  const isLead = (i: ReviewItem) => i.text === verdict.lead;
  return [...all.filter(isLead), ...all.filter((i) => !isLead(i))];
}

/**
 * Whether the empty state may say "clean": a top score, and no Structure note
 * about something not checked or not charged (unread hook lines, #1376).
 */
function structureIsClean(score: AuditReport["score"]): boolean {
  const structure = score.categories.find((c) => c.key === "Structure");
  return (
    score.overall === 100 && (structure?.advisoryFindings ?? []).length === 0
  );
}

/**
 * The fixes-section empty state (shown when there are no auto-fix recommendations).
 * A GREEN "structure is clean" all-clear is ONLY honest when the report is TRULY
 * clean — `overall === 100`, i.e. zero graded deductions. Many graded detectors are
 * intentionally NOT turned into recommendations (a mistyped model, disallowedTools
 * typo, MCP-config failure, skill-resource ref), so
 * "no recommendations" does NOT mean "clean": those findings lower the score and show
 * in the rings/verdict (and, for safety, the review cards below). In that case show
 * NEUTRAL "no auto-fix" wording instead of a green all-clear.
 */
function FixesEmptyState({ clean }: { clean: boolean }) {
  return clean ? (
    <p className={cn("flex items-center gap-2 text-base", TEXT.good)}>
      <CheckCircle2 size={18} aria-hidden /> No deterministic fixes — the
      structure is clean.
    </p>
  ) : (
    <p className="text-base text-muted-foreground">
      No deterministic auto-fixes — review the flagged findings above.
    </p>
  );
}

/** Impact band for a fix: bigger score gain ⇒ hotter. Never green (green =
 * passing only), so a fix card never masquerades as a clean signal. */
function impactBand(points: number): Tone {
  if (points >= 8) return "bad";
  if (points >= 3) return "warn";
  return "na";
}

/** Copy a paste-ready agent prompt that applies this fix in the real repo. */
function CopyFix({ r }: { r: Recommendation }) {
  const [copied, setCopied] = useState(false);
  const prompt = `In this repo, ${r.fix}. Context: ${r.rationale} (detector: ${r.detector}).`;
  const copy = (): void => {
    void navigator.clipboard?.writeText(prompt).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => undefined,
    );
  };
  return (
    <button
      type="button"
      onClick={copy}
      title={prompt}
      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-sm font-medium hover:border-foreground"
    >
      {copied ? (
        <Check size={14} className={TEXT.good} aria-hidden />
      ) : (
        <Copy size={14} className="text-muted-foreground" aria-hidden />
      )}
      <span className={cn(copied && TEXT.good)}>
        {copied ? "copied!" : "copy agent prompt"}
      </span>
    </button>
  );
}

/** The fix line + its copy button + the detector's explainer link. */
function FixActions({ r }: { r: Recommendation }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <CopyFix r={r} />
      <CheckLink
        slug={r.detector}
        className="font-mono text-sm text-muted-foreground hover:text-foreground"
      >
        {r.detector}
      </CheckLink>
    </div>
  );
}

/** One numbered item of the standalone report's "Do these first" list. The
 * numeral and the key line take the item's band; the body is ink. */
function TodoItem({
  n,
  tone,
  keyLine,
  children,
}: {
  n: number;
  tone: Tone;
  keyLine: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="grid grid-cols-[2.75rem_1fr] gap-x-3.5 border-t border-border py-7 first:border-t-0 first:pt-1 @min-[40rem]:grid-cols-[5rem_1fr]">
      <span
        aria-hidden
        className={cn(
          "font-display text-[56px] font-semibold leading-[0.85] tabular-nums @min-[40rem]:text-7xl",
          TEXT[tone],
        )}
      >
        {n}
      </span>
      <div className="min-w-0">
        <p
          className={cn(
            "mb-1.5 flex flex-wrap gap-x-3 font-display text-[15px] font-semibold",
            TEXT[tone],
          )}
        >
          {keyLine}
        </p>
        {children}
      </div>
    </li>
  );
}

/**
 * "Do these first": the ranked fixes (biggest score gain first), then the
 * charged findings that have no auto-fix ({@link reviewItems}). Each takes its
 * own ring's band, so the list and the ring agree.
 */
function TodoList({
  fixes,
  reviews,
  read,
}: {
  read: readonly AuditedHarness[];
  fixes: readonly { r: Recommendation; points: number }[];
  reviews: readonly ReviewItem[];
}) {
  return (
    <ol>
      {fixes.map(({ r, points }, i) => (
        <TodoItem
          key={`fix-${i}`}
          n={i + 1}
          tone={impactBand(points)}
          keyLine={
            <>
              <span>
                {r.action} · {r.surface}
              </span>
              {points > 0 && <span>+{points} pts</span>}
              {heldFor(r, read) && <span>{heldFor(r, read)}</span>}
            </>
          }
        >
          <p className="max-w-[64ch] text-[17px] leading-relaxed [text-wrap:pretty]">
            {r.rationale}
          </p>
          <p className="mt-2 max-w-[64ch] text-base leading-relaxed text-foreground-soft">
            → {r.fix}
          </p>
          <FixActions r={r} />
        </TodoItem>
      ))}
      {reviews.map((f, i) => (
        <TodoItem
          key={`review-${i}`}
          n={fixes.length + i + 1}
          tone={f.tone}
          keyLine={<span>{f.ring}</span>}
        >
          <p className="max-w-[64ch] text-[17px] leading-relaxed [text-wrap:pretty]">
            {f.text}
          </p>
          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[15px] text-muted-foreground">
            <span>Your call — no deterministic fix</span>
            {f.explainer !== null && (
              <CheckLink
                slug={f.explainer}
                className="text-foreground decoration-solid"
              >
                What&apos;s this?
              </CheckLink>
            )}
          </p>
        </TodoItem>
      ))}
    </ol>
  );
}

/** `✗` is a defect, `⚠` is not broken: an advisory rule's finding, or an advisory one. */
const markOf = (res: RuleResult, f: RuleFinding): string =>
  res.advisory || f.advisory ? "⚠" : "✗";

/** How many places one line names before it counts the rest. */
const PLACES_SHOWN = 5;

/** The findings that say the same, together: forty skills with one gap are one line. */
function sameWords(res: RuleResult): RuleFinding[][] {
  const groups = new Map<string, RuleFinding[]>();
  for (const f of res.findings) {
    const key = JSON.stringify([markOf(res, f), f.message, f.harnesses]);
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  return [...groups.values()];
}

/** `path:line, path, +3 more`. */
function placesText(findings: RuleFinding[]): string {
  const rest = findings.length - PLACES_SHOWN;
  return [
    ...findings
      .slice(0, PLACES_SHOWN)
      .map((f) => (f.line === undefined ? f.path : `${f.path}:${f.line}`)),
    ...(rest > 0 ? [`+${rest} more`] : []),
  ].join(", ");
}

/** The rules that cost points and that this repository's config leaves out, so
 * a grade is read beside what it does not count. */
function NotCountedNote({ left }: { left: NotCounted[] }) {
  return (
    <p className="mt-6 text-sm leading-snug text-muted-foreground">
      Left out of the grade by .testbudrc.json:{" "}
      {left
        .map(
          ({ rule, how, findings }) =>
            `${rule} (${how === "off" ? "off" : "off for some files"}, ${plural(findings, "finding")})`,
        )
        .join(", ")}
    </p>
  );
}

/** The graded rules' findings: each where it is written (`path:line`), so a
 * reader can open the file at the line. A finding that fails is marked `✗`, a
 * suggestion `⚠`. */
function FindingsBlock({
  results,
  read,
}: {
  results: RuleResult[];
  read: readonly AuditedHarness[];
}) {
  return (
    <section className="mt-8" aria-label="Located findings">
      <p className="font-display text-[15px] font-semibold">Where</p>
      <ul className="mt-2 space-y-1.5">
        {results.map((res) => (
          <li key={res.rule} className="text-sm leading-snug">
            <span className="break-all font-mono">{res.rule}</span>
            <ul className="mt-1 space-y-1 pl-3">
              {sameWords(res)
                .map((same) => ({ same, f: same[0] }))
                .map(({ same, f }) => (
                  <li
                    key={`${f.path}:${f.line ?? 0}:${f.subject}:${f.message}`}
                  >
                    <span aria-hidden className="mr-1">
                      {markOf(res, f)}
                    </span>
                    <span className="break-all font-mono">
                      {placesText(same)}
                    </span>{" "}
                    {same.length === 1 && (
                      <span className="break-all font-mono">{f.subject}</span>
                    )}{" "}
                    <span className="text-muted-foreground">
                      — {f.message}
                      {heldFor(f, read) && ` (${heldFor(f, read)})`}
                    </span>
                  </li>
                ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** An ungraded rule group: every rule of it the run turned on and what it
 * found, in a block of its own — muted, and headed by the group's own label
 * ("not graded"), so a reader does not hunt the rings for points these findings
 * cost: they cost none. */
function UngradedBlock({ group }: { group: UngradedGroup }) {
  return (
    <section className="mt-8" aria-label={group.label}>
      <p className="font-display text-[15px] font-semibold text-muted-foreground">
        {group.label}
      </p>
      {group.blurb && (
        <p className="mt-1 text-sm leading-snug text-muted-foreground">
          {group.blurb}
        </p>
      )}
      <ul className="mt-2 space-y-1.5">
        {group.rules.map((res) => (
          <li key={res.rule} className="text-sm leading-snug text-na-ink">
            <span className="break-all font-mono">{res.rule}</span>
            {res.findings.length === 0 ? (
              <span className="text-muted-foreground"> — nothing found</span>
            ) : (
              <ul className="mt-1 space-y-1 pl-3">
                {res.findings.map((f) => (
                  <li key={`${f.path}:${f.line ?? 0}:${f.message}`}>
                    {f.kind === "note" ? (
                      <Info
                        size={13}
                        className="mr-1 inline align-[-2px]"
                        aria-hidden
                      />
                    ) : (
                      <span aria-hidden className="mr-1">
                        {res.advisory ? "⚠" : "✗"}
                      </span>
                    )}
                    <span className="break-all font-mono">{f.subject}</span>{" "}
                    <span className="text-muted-foreground">
                      ({f.path}
                      {f.line === undefined ? "" : `:${f.line}`}) — {f.message}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Each harness's always-loaded context: a harness loads its own files, so two
 * of them are two answers, never one sum. A repository one harness reads has no
 * heading to name it. */
function LoadedPerHarness({ costs }: { costs: readonly ContextCostReport[] }) {
  return (
    <div className="space-y-12">
      {costs.map(({ harness, alwaysLoaded }) => (
        <div key={harness}>
          {costs.length > 1 && (
            <h3 className="mb-4 font-display text-[17px] font-semibold">
              {harness}
            </h3>
          )}
          <AlwaysLoaded data={alwaysLoaded} />
        </div>
      ))}
    </div>
  );
}

/** Styles to list; `"not-supported"` and an absent field both list none. */
function styleCount(n: AuditReport["inventory"]["outputStyles"]): number {
  return typeof n === "number" ? n : 0;
}

export function Report({
  data,
  showFooter = true,
}: {
  data: AuditReport;
  /** The "Generated by testbud" footer. On by default (the standalone HTML report's
   *  only attribution); the site's report page turns it off — the page already brands. */
  showFooter?: boolean;
}) {
  const { score, verdict, recommendations, meta } = data;
  const overall = score.overall;

  useEffect(() => {
    // The report is the page it sits on (the CLI's HTML file, the site's /report
    // page), so the grade in the tab title is the point.
    document.title =
      overall === null
        ? `testbud — ${basename(meta.dir)}`
        : `testbud — ${score.grade} (${overall}) · ${basename(meta.dir)}`;
  }, [overall, score.grade, meta.dir]);

  // Points map, index-aligned to recommendations; rank fixes by real impact.
  const pointsFor = (i: number): number =>
    verdict.perRecommendation.find((p) => p.index === i)?.pointsIfFixed ?? 0;
  const rankedFixes = recommendations
    .map((r, i) => ({ r, points: pointsFor(i) }))
    .sort((a, b) => b.points - a.points);

  return (
    <FullReport data={data} rankedFixes={rankedFixes} showFooter={showFooter} />
  );
}

type RankedFix = { r: Recommendation; points: number };

/** One section of the standalone report, rendered with its ground. */
type Section = { key: string; render: (alt: boolean) => ReactNode };

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function categoriesSection(data: AuditReport, reviewed: ReadonlySet<string>) {
  const { score, ungraded, findings, notCounted } = data;
  return (alt: boolean) => (
    <Band id="report-categories" title="Categories" alt={alt}>
      <CategoryRings categories={score.categories} />
      <FlaggedList categories={score.categories} exclude={reviewed} />
      {findings && (
        <FindingsBlock results={findings} read={data.meta.harnesses} />
      )}
      {notCounted && <NotCountedNote left={notCounted} />}
      {/* Apart from the rings: these findings are not in any category,
          because no category is graded on them. */}
      {ungraded?.map((g) => (
        <UngradedBlock key={g.group} group={g} />
      ))}
    </Band>
  );
}

function todoSection(
  data: AuditReport,
  fixes: readonly RankedFix[],
  reviews: readonly ReviewItem[],
) {
  const empty = fixes.length === 0 && reviews.length === 0;
  const eyebrow = [
    fixes.length > 0 &&
      `${fixes.length} fix${fixes.length === 1 ? "" : "es"}, biggest gain first`,
    reviews.length > 0 && `${reviews.length} with no auto-fix`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (alt: boolean) => (
    <Band
      id="report-todo"
      title={empty ? "Fixes" : "Do these first"}
      eyebrow={eyebrow || undefined}
      alt={alt}
    >
      {empty ? (
        <FixesEmptyState clean={structureIsClean(data.score)} />
      ) : (
        <TodoList read={data.meta.harnesses} fixes={fixes} reviews={reviews} />
      )}
    </Band>
  );
}

function rulesSection(data: AuditReport): Section | null {
  const { rulesInventory, ruleRouting } = data;
  const routed =
    ruleRouting &&
    (ruleRouting.segmented > 0 ||
      (ruleRouting.possible?.length ?? 0) > 0 ||
      (ruleRouting.skipped?.length ?? 0) > 0);
  if ((rulesInventory?.length ?? 0) === 0 && !routed) return null;
  // EXPERIMENTAL + demoted below the deterministic sections. Detection is a
  // heuristic, precision-first filter (it misses some rules), so it sits low
  // and is badged experimental so a reader doesn't read it as a settled
  // finding like the reference/hook checks above.
  const none = (rulesInventory?.length ?? 0) === 0;
  return {
    key: "rules",
    render: (alt) => (
      <Band
        id="report-rules"
        alt={alt}
        title={
          <>
            Your rules → enforced
            <Badge className="border-warn text-warn-ink">experimental</Badge>
          </>
        }
      >
        <p className="mb-6 max-w-[64ch] text-base leading-relaxed text-foreground-soft">
          {none
            ? // No documented rule resolved to an off-the-shelf linter rule —
              // so don't imply enforcement (the honest non-JS / no-linter case).
              "No supported linter resolved here. Rule cross-referencing covers ESLint, Ruff, Pylint, Clippy & RuboCop — on other stacks your references, structure & safety are still verified; enforcing a documented rule just needs one of those linters."
            : "Prose rules in your instruction file that map to an off-the-shelf lint rule — and whether it's actually enforced. Detection is a heuristic, precision-first preview: it won't catch every rule."}
        </p>
        <RuleInventory data={rulesInventory ?? []} routing={ruleRouting} />
      </Band>
    ),
  };
}

/** The optional sections, in reading order; an absent one is skipped. */
function detailSections(data: AuditReport): Section[] {
  const { adoptability, contextCost, observations } = data;
  const out: (Section | null)[] = [
    adoptability
      ? {
          key: "refs",
          render: (alt) => (
            <Band id="report-refs" title="Broken references" alt={alt}>
              <p className="mb-6 max-w-[64ch] text-base leading-relaxed text-foreground-soft">
                Machine-verifiable references in your instruction file — files,
                scripts, symbols — checked against your actual repo and config.
                These don&apos;t resolve.
              </p>
              <Adoptability data={adoptability} />
            </Band>
          ),
        }
      : null,
    contextCost
      ? {
          key: "loaded",
          render: (alt) => (
            <Band id="report-loaded" title="Always-loaded context" alt={alt}>
              <LoadedPerHarness costs={contextCost} />
            </Band>
          ),
        }
      : null,
    observations && observations.total > 0
      ? {
          key: "ledger",
          render: (alt) => (
            <Band id="report-ledger" title="Flight recorder" alt={alt}>
              <p className="mb-6 max-w-[64ch] text-base leading-relaxed text-foreground-soft">
                What your harness actually did in real sessions — read off the
                local{" "}
                <code className="rounded-md bg-code px-1.5 py-0.5 font-mono text-[0.9em]">
                  .testbud/runs.jsonl
                </code>{" "}
                ledger.
              </p>
              <Observations data={observations} />
            </Band>
          ),
        }
      : null,
    rulesSection(data),
  ];
  return out.filter((x): x is Section => x !== null);
}

/** `5 GitHub Copilot (not supported yet), 1 unreadable`: what was skipped, by reason. */
function skippedText(skipped: readonly SkippedFile[]): string {
  const reasons = skipped.map((s) => {
    switch (s.reason) {
      case "unsupported-tool":
        return `${s.tool} (not supported yet)`;
      case "unreadable":
        return "unreadable";
      case "unread-folder":
        return s.unknownFolder === undefined
          ? "in folders none of your agents reads"
          : `in ${s.unknownFolder} (testbud does not know which agent reads it)`;
    }
  });
  return [...new Set(reasons)]
    .map((r) => `${reasons.filter((x) => x === r).length} ${r}`)
    .join(", ");
}

/** What the grade covers, said only when some agent file was not checked. */
function CoverageLine({ coverage }: { coverage: AuditReport["coverage"] }) {
  if (coverage === undefined || coverage.skipped.length === 0) return null;
  return (
    <p className="mt-2 text-[15px] text-foreground-soft">
      Checked {plural(coverage.checked, "file")}, skipped{" "}
      {coverage.skipped.length}: {skippedText(coverage.skipped)}
    </p>
  );
}

/** The entries no harness loads, said only when there is one. */
function NotLoadedLines({ entries }: { entries: AuditReport["notLoaded"] }) {
  if (entries === undefined || entries.length === 0) return null;
  return (
    <div className="mt-4 text-[15px] text-foreground-soft">
      <p>Not loaded:</p>
      <ul className="mt-1 list-disc pl-5">
        {entries.map((e) => (
          <li key={`${e.surface} ${entryLabel(e)} ${e.why}`}>
            {e.surface} <code className="break-all">{entryLabel(e)}</code>:{" "}
            {e.why}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "What it ships" — context, not a finding, so it closes the report as one
 * line; the optional spec-adoption fold sits under it, collapsed. */
function ShipsSection({ data, alt }: { data: AuditReport; alt: boolean }) {
  const { inventory, adoptable } = data;
  const styles = styleCount(inventory.outputStyles);
  return (
    <section
      aria-label="What it ships"
      className={cn("px-5 py-10 @min-[40rem]:px-10", alt && "bg-band")}
    >
      <div className="mx-auto max-w-[66rem]">
        <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[15px] text-foreground-soft">
          <span className="font-display font-semibold text-foreground">
            Ships
          </span>
          <span>{inventory.skills} skills</span>
          <span>{inventory.agents} agents</span>
          <span>{inventory.hooks} hooks</span>
          <span>{inventory.commands} commands</span>
          {styles > 0 && <span>{styles} output styles</span>}
          <span>MCP {inventory.mcp ? "yes" : "no"}</span>
          {inventory.untested > 0 && (
            <span className={TEXT.warn}>{inventory.untested} untested</span>
          )}
        </p>
        <CoverageLine coverage={data.coverage} />
        <NotLoadedLines entries={data.notLoaded} />
        <Setups setups={data.setups} />
        {/* Optional, folded, last on purpose: spec-adoption is a hardening
            upsell, not a failure — surfacing "N surfaces not yet managed" high
            up reads as a nag to a first-time reader. Collapsed by default. */}
        {adoptable && adoptable.surfaces.length > 0 && (
          <details className="group mt-6">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 font-display text-[15px] font-semibold text-foreground-soft hover:text-foreground">
              <ChevronRight
                size={16}
                aria-hidden
                className="transition-transform group-open:rotate-90"
              />
              Optional — turn {plural(adoptable.surfaces.length, "surface")}{" "}
              into typed specs
            </summary>
            <p className="mb-4 mt-3 max-w-[64ch] text-base text-foreground-soft">
              Hardening, not a fix: make testbud verify these surfaces&apos;
              references — fully, or one at a time. Skip it until you want CI to
              gate them.
            </p>
            <Adopt data={adoptable} />
          </details>
        )}
      </div>
    </section>
  );
}

/**
 * The standalone report (the CLI's HTML file): a gauge hero, then full-width
 * bands that alternate ground — categories, what to do first, and the detail
 * sections the data carries. No cards: a band is the only container.
 */
function FullReport({
  data,
  rankedFixes,
  showFooter,
}: {
  data: AuditReport;
  rankedFixes: readonly RankedFix[];
  showFooter: boolean;
}) {
  const { score, verdict, meta } = data;
  const reviews = reviewItems(data);
  const reviewed: ReadonlySet<string> = new Set(reviews.map((r) => r.text));
  const sections: Section[] = [
    { key: "categories", render: categoriesSection(data, reviewed) },
    { key: "todo", render: todoSection(data, rankedFixes, reviews) },
    ...detailSections(data),
  ];
  return (
    <>
      {/* A container, so every breakpoint below measures the report's own width:
          embedded in a page (the site's demo frame), a viewport breakpoint fired
          the two-column layouts inside a column too narrow for them. */}
      <main className="@container">
        <Hero
          verdict={verdict}
          overall={score.overall}
          name={basename(meta.dir)}
          harness={meta.harnesses.map((h) => h.name).join(" + ")}
        />
        {sections.map((sec, i) => (
          <Fragment key={sec.key}>{sec.render(i % 2 === 1)}</Fragment>
        ))}
        <ShipsSection data={data} alt={sections.length % 2 === 1} />
      </main>
      {showFooter && (
        <footer className="px-5 pb-10 pt-6 text-center text-sm text-muted-foreground">
          Generated by{" "}
          <a
            href="https://testbud.dev"
            target="_blank"
            rel="noreferrer"
            className="underline decoration-dotted underline-offset-2"
          >
            testbud
          </a>{" "}
          — we run your harness, not just read it.
        </footer>
      )}
    </>
  );
}
