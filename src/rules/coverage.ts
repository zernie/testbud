/**
 * `coverage` — the share of enabled linter rules, or of npm scripts, that the
 * specs declare is under its threshold. Off until a threshold is set; what it
 * finds is about the repository, not a file. See docs/rules/coverage.md.
 */
import { declaredShareOptions } from "../core/config-schema.js";
import { defineRule, type Answer, type RepoFacts } from "../core/rule.js";
import type { CoverageThresholds } from "../core/types.js";

type Facts = Pick<RepoFacts, "linterRules" | "scripts">;

const held = (ok: boolean, message: string): Answer[number] => ({
  kind: ok ? "holds" : "repository",
  message,
});

const linterShare = (repo: Facts, threshold: number): Answer[number] => {
  const { enabled, documented } = repo.linterRules();
  const percent = enabled > 0 ? Math.round((documented / enabled) * 100) : 100;
  return held(
    percent >= threshold,
    `linterRules: ${String(percent)}% (threshold: ${String(threshold)}%)`,
  );
};

const scriptShare = async (
  repo: Facts,
  threshold: number,
): Promise<Answer[number]> => {
  const share = await repo.scripts();
  return "unreadable" in share
    ? held(false, `scripts: package.json does not parse (${share.unreadable})`)
    : held(
        share.percent >= threshold,
        `scripts: ${String(share.percent)}% (threshold: ${String(threshold)}%)`,
      );
};

export const coverage = defineRule({
  id: "coverage",
  runs: "once",
  printed: { heading: "Coverage thresholds", annotated: "never" },
  group: "workflow",
  bucket: "external-decidable",
  surface: ["instruction"],
  defaultSeverity: "off",
  cure: "edit",
  summary: "The spec covers ≥ threshold of linter rules / npm scripts.",
  detector: "computeScriptCoverage",
  options: declaredShareOptions,
  weights: "free",
  findings: async (
    repo: Facts,
    options: Readonly<CoverageThresholds> | undefined,
  ): Promise<Answer> => {
    const { linterRules, scripts } = options ?? {};
    return [
      ...(linterRules === undefined ? [] : [linterShare(repo, linterRules)]),
      ...(scripts === undefined ? [] : [await scriptShare(repo, scripts)]),
    ];
  },
});
