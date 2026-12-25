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
import { optimize, formatOptimize } from "./optimize.js";
import { auditAlertList, formatScanReport } from "./scan.js";
import { cleanupTmpDir, makeTmpDir } from "./core/test-utils.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { scanOne } from "./testing/scan-one.test-support.js";
import { committedSettings } from "./testing/layout-files.test-support.js";
import { projectHome } from "./core/layout-lists.js";

/** A skill holding none of the trifecta tools, so the Safety ring is clean. */
const CLOSED_SKILL =
  "---\nname: notes\ndescription: Summarise the meeting notes in this folder when asked for a recap.\nallowed-tools: Read\ndisallowed-tools: WebFetch, WebSearch, Bash\n---\n\nRead the notes.\n";

/** Write `text` at `path`, its folders made first. */
function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** The audit of a repo with `lines` hand-written hook lines, and a clean skill if asked. */
function audited(
  adapter: Parameters<Parameters<typeof sharedSuite>[1]>[0],
  lines: readonly string[],
  skill: "with-skill" | "hooks-only" = "hooks-only",
) {
  const { layout, dialect } = adapter;
  const dir = makeTmpDir("wiring-claim");
  try {
    write(
      join(dir, committedSettings(layout).path),
      committedSettings(layout).codec.render({
        hooks: {
          Stop: lines.map((command) => ({
            hooks: [{ type: "command", command }],
          })),
        },
      }),
    );
    const skills = projectHome(layout, "skill") ?? "skills";
    if (skill === "with-skill")
      write(join(dir, skills, "notes", "SKILL.md"), CLOSED_SKILL);
    const scan = applyRules(
      RULES,
      RULE_GROUPS,
      ruleResolver(defaultSeverities(RULES)),
      scanOne(diskView(dir), { layout, dialect }),
    );
    const report = buildAuditReport(scan, {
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
      verbose: formatScanReport(scan),
      optimized: formatOptimize(optimize(gradedView(scan))),
    };
  } finally {
    cleanupTmpDir(dir);
  }
}

const integrityRow = (screen: readonly string[]): string =>
  screen.find((l) => l.startsWith("  Integrity ")) ?? "";

const TWO_LINES = ["bash /nowhere/guard.sh", "bash /nowhere/missing.sh"];

sharedSuite("hook lines testbud did not write", (adapter) => {
  const two = TWO_LINES;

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
});

const row = (screen: readonly string[], name: string): string =>
  screen.find((l) => l.startsWith(`  ${name} `)) ?? "";

sharedSuite(
  "the other sentences that would speak for unread hook lines",
  (adapter) => {
    const two = TWO_LINES;
    it("never calls the hooks tested", () => {
      const { screen, report } = audited(adapter, two);
      // Guards: "all tested" or "nothing to test" over hooks never measured.
      expect(row(screen, "Tests & evals")).not.toMatch(
        /all tested|nothing to test/,
      );
      // Guards: the Tested ring reading 100, or "clean", over the same hooks.
      const tested = report.score.categories.find((c) => c.key === "Tested");
      expect(tested?.score).toBeNull();
      expect(tested?.findings.join("\n")).toMatch(/2 hand-written hook lines/);
    });

    it("limits the --verbose and optimize all-clear to what was checked", () => {
      const { verbose, optimized } = audited(adapter, two, "with-skill");
      // Guards: "no structural issues found" speaking for unread lines.
      expect(verbose).toMatch(/no structural issues found in what was checked/);
      // Guards: "the structure is clean" speaking for unread lines.
      expect(optimized).not.toMatch(/structure is clean/);
    });

    it("never calls the report clean", () => {
      const { report } = audited(adapter, two, "with-skill");
      expect(report.score.overall).toBe(100);
      // Guards: the verdict in --json and HTML saying nothing is flagged.
      expect(JSON.stringify(report.verdict)).not.toMatch(
        /[Cc]lean|nothing flagged/,
      );
    });

    it("limits the Safety all-clear to skills and agents", () => {
      const { screen } = audited(adapter, two, "with-skill");
      // Guards: "nothing here" covering hook scripts that could send data.
      expect(row(screen, "Safety")).toContain("✓");
      expect(row(screen, "Safety")).not.toContain("nothing here");
      for (const line of screen) {
        if (line.startsWith("  Safety "))
          expect(line.length).toBeLessThanOrEqual(64);
      }
    });

    it("keeps every all-clear when there is no such line", () => {
      const { screen, report, verbose } = audited(adapter, [], "with-skill");
      // Guards: the narrowed wording reaching a repo with nothing unchecked.
      expect(row(screen, "Safety")).toContain("nothing here");
      expect(verbose).not.toMatch(/in what was checked/);
      expect(report.verdict.headline).toBe("Clean.");
    });
  },
);

sharedSuite("unread hook lines in the report JSON", (adapter) => {
  const two = TWO_LINES;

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
