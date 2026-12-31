/**
 * Plugin health leaderboard — rank many plugins by the deterministic structural
 * signals `scan` already computes (research/divergent-bets.md #9, the engine).
 *
 * This is the no-model half: a defensible health score from concrete facts
 * (missing hook scripts, skills the model is never offered, agents with no tool
 * contract, untested surfaces). It deliberately does NOT score on the loader's
 * free-text warnings — those include doc-mention false positives (see
 * src/scan.ts), and a ranking that penalizes a prose mention would be unfair.
 * The behavioural columns (real trigger-rate, observed egress, safety) need a
 * model and stack on top later; this part runs anywhere in CI for free.
 */

import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

import { scanHarnesses } from "./scan-harnesses.js";
import type { ScanReport } from "./scan.js";
import type { FileView, ViewOf } from "./core/file-view.js";
import { withoutRoots, type DeclaredHarness } from "./adapter-registry.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { mapNonEmpty, type NonEmpty } from "./core/harness-evidence.js";
import { readersAt } from "./repository-readers.js";
import { applyRules, gradedView, type RuleSwitch } from "./core/apply-rules.js";
import type { RuleSet } from "./core/rule.js";
import { byDefaults } from "./overrides.js";
import { withGrade } from "./score-core.js";
import { type PluginScore, scoreReport } from "./score-report.js";

// TODO(#1563): read the manifests the layout lists.
/** The plugin's declared name (`.claude-plugin/plugin.json`), for a real label in
 * the ranking instead of a SHA-pinned dir basename. Falls back to the basename. */
function pluginLabel(dir: string): string {
  const p = join(dir, ".claude-plugin", "plugin.json");
  if (existsSync(p)) {
    try {
      const name = (JSON.parse(readFileSync(p, "utf-8")) as { name?: string })
        .name;
      if (typeof name === "string" && name.length > 0) return name;
    } catch {
      // fall through to the basename
    }
  }
  return basename(dir) || dir;
}

/** `view` as every one of `harnesses` loads it, merged into one report. */
const scanUnderEvery = (
  view: FileView,
  harnesses: NonEmpty<DeclaredHarness>,
  dirAsNamed: string,
): ScanReport =>
  scanHarnesses(
    view,
    mapNonEmpty(
      harnesses,
      ({ adapter: { layout, dialect, hookProtocol }, roots }) => ({
        layout,
        dialect,
        answerEffect: hookProtocol?.experimental_answerEffect,
        roots,
      }),
    ),
    { dirAsNamed },
  );

/** How a ranking reads the directories, and by which rules it judges them. */
export interface RankOptions {
  /** How a directory is read: the root passes the disk view. */
  readonly viewOf: ViewOf;
  /** The set the root hands in. */
  readonly rules: RuleSet;
  /** The rules as a directory's own config sets them, or null when it has none. */
  readonly ownRules?: (dir: string) => RuleSwitch | null;
  /**
   * The harness whose marketplace listed these directories: its members are
   * that harness's plugins, so they are read under it and no other.
   */
  readonly listedBy?: HarnessAdapter;
}

/**
 * Scan + score each directory, ranked best-first (ties broken by name).
 *
 * 🔴 PER-DIRECTORY HARNESSES, because a leaderboard is a list of OTHER
 * people's repos and they do not all target the same harness. `testbud audit` on
 * ONE target resolves the adapter (`resolveHarnessSelection`) and threads
 * `adapter.layout` into `scanPlugin`; the multi-target branch of the same command
 * called `scanPlugin(dir)` bare, so every Codex plugin in a board was scanned with
 * the Claude Code layout — no surfaces found, nothing to deduct, and it ranked at
 * the TOP. A silent zero reads as a perfect score.
 *
 * The directory's OWN files only (no `--harness=`/config override): the flag and
 * the config key describe the repo the user is standing in, not the N vendored
 * directories being compared, so forcing one harness onto all of them would be the
 * same bug wearing a different hat. A directory several harnesses read is scored
 * as all of them, and one with files of none as every harness it could be for.
 *
 * Every directory is scored with the rules at their DEFAULTS, so the numbers
 * compare: a repository that turns a rule off is not healthier for it, and its
 * row says what it turned off.
 */
export const rankPlugins = (
  dirs: readonly string[],
  options: RankOptions,
): readonly PluginScore[] =>
  // Not scored ranks below every score: it is no grade, not a low one.
  dirs
    .map((dir) => rowOf(dir, options))
    .sort(
      (a, b) =>
        (b.score ?? -1) - (a.score ?? -1) || a.name.localeCompare(b.name),
    );

/** One directory, scanned and scored. */
function rowOf(
  dir: string,
  { viewOf, rules, ownRules, listedBy }: RankOptions,
): PluginScore {
  const report = scanUnderEvery(
    viewOf(dir),
    listedBy === undefined
      ? readersAt({ root: dir })
      : [withoutRoots(listedBy)],
    dir,
  );
  const { score, issues } = scoreReport(gradedView(byDefaults(rules, report)));
  const own = ownRules?.(dir) ?? null;
  const left = own === null ? [] : applyRules(rules, own, report).notCounted;
  return {
    dir,
    name: pluginLabel(dir),
    issues,
    report,
    ...(left.length === 0 ? {} : { notCountedThere: left }),
    ...withGrade(score),
  };
}

/**
 * A note for the "all clean" leaderboard — the deterministic axis mostly grades
 * real plugins A/B, and the dramatic failures (skills that don't fire,
 * descriptions that collide) live in the model-gated trigger-rate tier the
 * ranking can't run. So a high-scoring board isn't "found nothing" — it's "the
 * next thing to check needs a model". Shown only when nothing scored below a B
 * (≥80) — a C or worse has a real structural finding to fix first. "" otherwise.
 */
function modelTierNote(scores: readonly PluginScore[]): string {
  if (scores.length === 0) return "";
  const minScore = Math.min(...scores.map((s) => s.score ?? 100));
  if (minScore < 80) return ""; // there's a real structural finding to fix first
  return (
    "\nAll structurally clean on the deterministic axis — where real plugins usually pass. " +
    "The failures that hide here (do skills FIRE? do descriptions collide?) need the " +
    "model-gated tier: run `npx testbud audit <dir>` interactively on one."
  );
}

/** Each directory whose own config turns a scored rule off, and which. */
function ownConfigLines(
  scores: readonly PluginScore[],
  bullet: string,
): readonly string[] {
  const rows = scores.flatMap(({ name, notCountedThere: left = [] }) =>
    left.length === 0
      ? []
      : [`${bullet}${name}: ${left.map(({ rule }) => rule).join(", ")}`],
  );
  return rows.length === 0
    ? []
    : [
        "",
        "Scored at the default settings. Left out by a plugin's own .testbudrc.json, counted here:",
        ...rows,
      ];
}

/** What the ranking leaves out, and the command that audits it. */
const ownProjectLine = (command: string | undefined): readonly string[] =>
  command === undefined
    ? []
    : [`This project has agent files of its own, not ranked: ${command}`];

/**
 * Format a ranked leaderboard as human-readable text. `projectCommand` audits
 * the project itself, when it has agent files the ranking leaves out.
 */
export function formatLeaderboard(
  scores: readonly PluginScore[],
  projectCommand?: string,
): string {
  const n = scores.length;
  const note = modelTierNote(scores);
  return [
    // Name the mode so a user who ran `audit ./plugins/*/` and expected one
    // report understands why they got a ranking — and how to drill in.
    `${String(n)} plugin${n === 1 ? "" : "s"} detected → leaderboard mode.`,
    "Ranked by deterministic structural health (no model). Audit a single directory for its full report.",
    "",
    "  #   score  grade  plugin",
    ...scores.map(textRow),
    ...ownConfigLines(scores, "  "),
    // The drill-in affordance — a local dir has no URL, so the per-plugin
    // "report link" is the command that renders its full report.
    "",
    "Full report for any plugin: npx testbud audit <dir>",
    ...ownProjectLine(projectCommand),
    ...(note === "" ? [] : [note]),
    "",
    ...TEXT_METHOD,
  ].join("\n");
}

function textRow(s: PluginScore, i: number): string {
  const rank = String(i + 1).padStart(2);
  const score = String(s.score ?? "—").padStart(3);
  const issue = s.issues.length > 0 ? ` — ${s.issues.join("; ")}` : "";
  return `  ${rank}  ${score}    ${s.grade ?? "—"}      ${s.name}${issue}`;
}

const TEXT_METHOD = [
  "Structural health only (no model). Weights: missing hook -15,",
  "skill left out -10, dead tool/MCP ref -8. Inherit-all subagents,",
  "data-leak risk and untested surfaces are advisory — shown, not scored.",
] as const;

const LEADERBOARD_METHOD =
  "_Structural health only (deterministic, no model): missing hook −15, " +
  "skill left out by its harness −10, dead-tool ref −8. " +
  "Inherit-all subagents, data-leak risk and untested surfaces are advisory " +
  "(shown, not scored). Behavioural columns (trigger-rate, collisions, egress) stack on top._";

/**
 * Format a ranked leaderboard as a Markdown table — the PUBLISHABLE form (a README,
 * a gist, the leaderboard site). Shows the top 2 deductions per plugin; the full
 * breakdown is in `--json`. Sibling of the plain-text {@link formatLeaderboard}.
 */
export function formatLeaderboardMarkdown(
  scores: readonly PluginScore[],
  projectCommand?: string,
): string {
  const project = projectCommand && `\`${projectCommand}\``;
  const note = modelTierNote(scores);
  return [
    `### Plugin health leaderboard (${String(scores.length)} scanned)`,
    "",
    ...ownProjectLine(project).flatMap((line) => [line, ""]),
    "| # | grade | score | plugin | top issues |",
    "| --: | :--: | --: | :-- | :-- |",
    ...scores.map(markdownRow),
    ...ownConfigLines(scores, "- "),
    ...(note === "" ? [] : ["", note.trim()]),
    "",
    LEADERBOARD_METHOD,
  ].join("\n");
}

function markdownRow(s: PluginScore, i: number): string {
  const issues =
    s.issues.length > 0 ? s.issues.slice(0, 2).join("; ") : "— clean";
  return `| ${String(i + 1)} | ${s.grade ?? "—"} | ${String(s.score ?? "—")} | \`${s.name}\` | ${issues} |`;
}
