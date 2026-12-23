/**
 * The Integrity all-clear beside hook lines testbud did not write (#1376): the
 * audit never reads them, so no surface may say they resolve, and each says how
 * many were left unchecked.
 */
import { dirname, join } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { formatFirstScreen } from "./audit-first-screen.js";
import { buildAuditReport } from "./audit-report.js";
import { wiringChecked } from "./audit-wiring-claim.js";
import { applyRules, gradedView } from "./core/apply-rules.js";
import { defaultSeverities } from "./core/rule.js";
import { diskView } from "./host/disk-view.io.js";
import { ruleResolver } from "./overrides.js";
import { RULES, RULE_GROUPS } from "./rules/index.js";
import { auditAlertList, scanPlugin } from "./scan.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

/** The audit of a repo whose one surface is `lines` hand-written hook lines. */
function audited(
  adapter: Parameters<Parameters<typeof sharedSuite>[1]>[0],
  lines: readonly string[],
) {
  const { layout, dialect } = adapter;
  const dir = makeTmpDir("wiring-claim");
  try {
    const settings = join(dir, layout.settingsPath);
    mkdirSync(dirname(settings), { recursive: true });
    writeFileSync(
      settings,
      layout.settings.render({
        hooks: {
          Stop: lines.map((command) => ({
            hooks: [{ type: "command", command }],
          })),
        },
      }),
    );
    const scan = applyRules(
      RULES,
      RULE_GROUPS,
      ruleResolver(defaultSeverities(RULES)),
      scanPlugin(diskView(dir), layout, dialect),
    );
    const report = buildAuditReport(scan, {
      harness: layout.name,
      testbudVersion: "0.0.0-test",
    });
    const screen = formatFirstScreen({
      name: "repo",
      report,
      scan: gradedView(scan),
      rules: RULES,
      alerts: auditAlertList(scan),
      fullReport: null,
    });
    return {
      screen: screen.split("\n"),
      report,
      checked: wiringChecked(scan),
    };
  } finally {
    cleanupTmpDir(dir);
  }
}

const integrityRow = (screen: readonly string[]): string =>
  screen.find((l) => l.startsWith("  Integrity ")) ?? "";

sharedSuite("hook lines testbud did not write", (adapter) => {
  const two = ["bash /nowhere/guard.sh", "bash /nowhere/missing.sh"];

  describe("the first screen", () => {
    it("claims nothing about hooks, names the count and points to testbud test", () => {
      const { screen, checked } = audited(adapter, two);
      // Guards: "hooks ... all resolve" over lines the audit never read (#1376).
      expect(checked).not.toContain("hooks");
      expect(integrityRow(screen)).not.toMatch(/\bhooks\b/);
      const text = screen.join("\n");
      // Guards: the unchecked lines dropped silently instead of counted.
      expect(text).toMatch(/\b2 hand-written hook lines not checked/);
      // Guards: no way offered to check them.
      expect(text).toContain("testbud test");
      // Guards: "Nothing broken found." speaking for lines nothing read.
      expect(text).not.toContain("Nothing broken found.");
      // Guards: a limit of the audit listed as something to fix.
      expect(text).not.toContain("Fix first");
      // Guards: the note wrapping on the first screen.
      for (const line of screen) {
        if (line.includes("hook line"))
          expect(line.length).toBeLessThanOrEqual(64);
      }
    });

    it("keeps the hooks claim and adds no note when there is no such line", () => {
      const { screen, checked } = audited(adapter, []);
      // Guards: the claim or the note changing for a repo with nothing unchecked.
      expect(checked).toContain("hooks");
      expect(screen.join("\n")).not.toMatch(/not checked/);
    });
  });

  it("carries the count in the report JSON, uncharged", () => {
    const { report } = audited(adapter, two);
    const structure = report.score.categories.find(
      (c) => c.key === "Structure",
    );
    // Guards: --json and the HTML report, rendered from it, staying silent.
    expect(structure?.advisoryFindings?.join("\n")).toMatch(
      /\b2 hand-written hook lines not checked.*testbud test/,
    );
    // Guards: the note costing points.
    expect(structure?.score).toBe(100);
  });
});
