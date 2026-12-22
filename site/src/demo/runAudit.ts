/**
 * The in-browser audit: run the SAME deterministic engine the CLI runs (the built
 * `dist/` code, via the `@engine/*` aliases) over a fetched file map, then build
 * the versioned `AuditReport` the shared `<Report>` renders. This is why the typed
 * result is INDISTINGUISHABLE in authority from the featured baked reports — it IS
 * the real artifact, computed client-side.
 */
import { scanFiles } from "@engine/scan-files";
import { buildAuditReport } from "@engine/audit-report";
import { formatFirstScreen } from "@engine/audit-first-screen";
import { auditAlertList } from "@engine/scan";
import { applyRules, gradedView } from "@engine/core/apply-rules";
import { defaultSeverities } from "@engine/core/rule";
import { ruleResolver } from "@engine/overrides";
import { RULES, RULE_GROUPS } from "@engine/rules/index";
import type { AuditReport } from "@testbud/report-view";
import type { RepoFiles } from "./fetchRepo";
import { cliPaint } from "./screen";

/** Cosmetic only — not rendered by `<Report>`; the live compute has no CLI version. */
const TESTBUD_VERSION = "live";

/** Where the CLI writes the full report by default; its screen ends by naming it. */
const FULL_REPORT = ".testbud/report/testbud-report.html";

/** One graded repo: the report, and the default screen the CLI prints for it. */
export interface Graded {
  readonly audit: AuditReport;
  /** The CLI's text with its colour codes (`./screen.ts`). */
  readonly screen: string;
}

/**
 * Grade a fetched repo. `meta.dir` is overridden to the
 * `owner/repo` slug so the report header reads as THEIR repo (the engine roots at
 * a synthetic `BROWSER_ROOT`, which would otherwise show as the dir name).
 */
export function runAudit(files: RepoFiles, slug: string): Graded {
  // Pass the repo name so a nameless root SKILL.md is labeled after the repo (as
  // the CLI does from the dir basename), not the synthetic BROWSER_ROOT.
  const repoName = slug.split("/")[1];
  const report = scanFiles(files, undefined, undefined, repoName);
  // A composition root, like the CLI: it hands the shipped rule set to the
  // engine. The browser has no `.testbudrc.json`, so every rule sits at its
  // shipped default.
  const shown = applyRules(
    RULES,
    RULE_GROUPS,
    ruleResolver(defaultSeverities(RULES)),
    report,
  );
  const audit = buildAuditReport(shown, {
    harness: "claude-code",
    testbudVersion: TESTBUD_VERSION,
  });
  const screen = formatFirstScreen(
    {
      name: repoName ?? slug,
      report: audit,
      scan: gradedView(shown),
      rules: RULES,
      alerts: auditAlertList(shown),
      fullReport: FULL_REPORT,
    },
    cliPaint,
  );
  // buildAuditReport's output is the engine's AuditReport; it's the SAME JSON shape
  // `@testbud/report-view`'s schema mirrors, so the cast is structural, not a lie.
  return {
    audit: {
      ...audit,
      meta: { ...audit.meta, dir: slug },
    } as unknown as AuditReport,
    screen,
  };
}
