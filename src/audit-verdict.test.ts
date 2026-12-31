/**
 * Verdict-engine suite (vitest, no fs/model): pure over a hand-built ScanReport.
 * The verdict sentence + per-recommendation `pointsIfFixed` are derived by
 * RE-SCORING (auditScore run again with a finding removed) and diffing the
 * overall — never a hardcoded number. We feed the REAL `auditScore` + `optimize`
 * outputs in (the same pieces buildAuditReport holds) so the detector→finding
 * mapping is exercised end-to-end, not mocked.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  auditScore,
  computeVerdict,
  optimize,
} from "./testing/graded.test-support.js";
import type { HarnessScan, ScanReport } from "./scan.js";
import { oneHarnessReport } from "./testing/one-harness-report.test-support.js";
import {
  agentWith,
  CLEAN_REPORT,
  FINDINGS,
  reportWith,
  SESSION_TRIFECTA,
} from "./score-fixtures.test-support.js";
import { CONFIDENT_BREAKAGE_CAP, pluralizeLabel } from "./score-core.js";
import { PRICES } from "./rules/prices.js";

const IGNORED = PRICES.fence.label;

/** A clean, loaded report; override fields per test. */
const makeReport = (over: Partial<HarnessScan> = {}): ScanReport =>
  // one command: a surface, so it is not the empty machine
  oneHarnessReport({ commands: 1, ...over });

/** The verdict computed from a report's REAL score + recommendations. */
function verdictFor(report: ScanReport) {
  return computeVerdict({ report, score: auditScore(report) });
}

/** A report with `n` skills their harness leaves out (each a −10 finding + a rec). */
const leftOut = (n: number): ScanReport =>
  reportWith([FINDINGS["skill-left-out"](n)]);

describe("computeVerdict", () => {
  it("a clean report reads A: nothing blocking", () => {
    const v = verdictFor(makeReport());
    expect(v.grade).toBe("A");
    expect(v.pointsToNextGrade).toBeNull();
    expect(v.fixesToNextGrade).toBeNull();
    expect(v.perRecommendation).toEqual([]);
    expect(v.sentence).toBe("A: clean. Nothing blocking, nothing flagged.");
  });

  it("an A that carries a graded finding names it (never 'clean')", () => {
    // An agent naming an unknown model alias: 100 − 5 = 95 (A), graded but NOT a
    // recommendation. The verdict must not claim clean while the report shows it.
    //
    // Deliberately not a confident breakage, which caps the score at 89 and so
    // cannot leave an A. An invalid model alias is a SILENT FALLBACK — the agent
    // still registers, it just ignores the value — so it dents without capping,
    // which is exactly the line the cap is drawn on
    // (score-core.ts::confidentBreakages).
    const report = makeReport({
      frontmatterValueIssues: [
        {
          path: "agents/x.md",
          field: "model",
          value: "sonnet-4",
          suggestion: "sonnet",
          message: 'model "sonnet-4" is not a known alias',
        },
      ],
    });
    expect(auditScore(report).overall).toBe(95);
    const v = verdictFor(report);
    expect(v.grade).toBe("A");
    expect(v.sentence).not.toMatch(/clean/);
    expect(v.sentence).toMatch(/flagged/);
  });

  it("names the fix COUNT + target grade when fixing recs raises the grade (one fix)", () => {
    // One skill left out: −10, and the grade is held at 89 while it is. Without
    // it, nothing is left to charge.
    const report = leftOut(1);
    expect(auditScore(report).overall).toBe(CONFIDENT_BREAKAGE_CAP);

    const v = verdictFor(report);
    expect(v.grade).toBe("B");
    expect(v.pointsToNextGrade).toBe(1);
    expect(v.fixesToNextGrade).toBe(1);
    expect(v.sentence).toBe("One fix away from an A.");
    expect(v.perRecommendation).toHaveLength(1);
  });

  it("names the fix COUNT (two) when a single fix is NOT enough to cross the band", () => {
    // One agent with three dead tools (−8 each) + an invalid model (−5, NOT a rec):
    // 100 − 24 − 5 = 71 (C). Reaching B (80) needs +9 → one −8 fix (→79) is short,
    // two (→87) cross. So the count must be 2, proven by cumulative re-score.
    const report = reportWith([
      agentWith("toolIssues")(3),
      FINDINGS["frontmatter-value"](1),
    ]);
    expect(auditScore(report).overall).toBe(71);

    const v = verdictFor(report);
    expect(v.grade).toBe("C");
    expect(v.pointsToNextGrade).toBe(9);
    expect(v.fixesToNextGrade).toBe(2);
    expect(v.sentence).toBe("Two fixes away from a B.");
    // The three tool findings are recs; the invalid model is not.
    expect(v.perRecommendation).toHaveLength(3);
  });

  it("pointsIfFixed is non-negative and sums no more than the gap to 100", () => {
    const report = leftOut(3);
    const base = auditScore(report).overall ?? 100; // 100 − 30 = 70
    const v = verdictFor(report);

    for (const p of v.perRecommendation) {
      expect(p.pointsIfFixed).toBeGreaterThanOrEqual(0);
    }
    // Each no-desc skill is worth exactly W_DEAD_UNIT = 10.
    expect(v.perRecommendation.map((p) => p.pointsIfFixed)).toEqual([
      10, 10, 10,
    ]);
    const sum = v.perRecommendation.reduce((n, p) => n + p.pointsIfFixed, 0);
    expect(sum).toBeLessThanOrEqual(100 - base);
  });

  it("a root whose folders have agent files is not called one without any", () => {
    const report = makeReport({ commands: 0 });
    const said = (hasOtherSetups: boolean) =>
      computeVerdict({
        report,
        score: auditScore(report, { hasOtherSetups }),
      }).sentence;
    // Guards: "no harness surface" over a list of folders that have one.
    expect(said(true)).toContain("at its root");
    expect(said(false)).not.toContain("at its root");
  });

  it("an unscored audit says no fix moves a number", () => {
    // An LSP-only plugin has no grade, whatever its hooks file says.
    const report = reportWith([FINDINGS["hook-event"](1)], {
      ...CLEAN_REPORT,
      skills: [],
      commands: 0,
      lsp: true,
    });
    const { recommendations } = optimize(report);
    expect(recommendations).toHaveLength(1);
    const v = verdictFor(report);
    expect(v.grade).toBeNull();
    // Guards: points promised toward a grade that does not exist (#1098).
    expect(v.perRecommendation).toEqual(
      recommendations.map((_, index) => ({ index, pointsIfFixed: 0 })),
    );
  });

  it("index-aligns perRecommendation to the input recommendations array", () => {
    const report = leftOut(2);
    const recommendations = optimize(report).recommendations;
    const v = verdictFor(report);
    expect(v.perRecommendation.map((p) => p.index)).toEqual(
      recommendations.map((_, i) => i),
    );
  });

  it("leads with the dominant finding when the fix list can't close the gap", () => {
    // A trifecta that runs unasked is a −10 graded penalty with NO recommendation
    // (its rule offers no fix). Two units → 100 − 20 = 80 (B); nothing in the fix
    // list can reach A, so fixesToNextGrade is null and the verdict is issue-forward.
    const report = reportWith([FINDINGS["fence"](2)]);
    expect(auditScore(report).overall).toBe(80);

    const v = verdictFor(report);
    expect(v.grade).toBe("B");
    expect(v.pointsToNextGrade).toBe(10);
    expect(v.fixesToNextGrade).toBeNull();
    expect(v.perRecommendation).toEqual([]);
    expect(v.sentence.startsWith(`B: 2 ${pluralizeLabel(2, IGNORED)}`)).toBe(
      true,
    );
    // Guards: "fixing everything testbud can fix" said with nothing on the fix
    // list, beside findings that each say they have no fix; the gap is named.
    expect(v.sentence).not.toMatch(/fixing everything/);
    expect(v.sentence).toContain(`${String(v.pointsToNextGrade)} points`);
  });

  it("with fixes on the list that fall short, says fixing them all is not enough", () => {
    // An undeclared MCP server: on the list, worth 0 points.
    const v = verdictFor(
      reportWith([FINDINGS["fence"](2), agentWith("mcpToolIssues")(1)]),
    );
    expect(v.fixesToNextGrade).toBeNull();
    // Guards: the two blocked shapes collapsing into one sentence again.
    expect(v.sentence).toMatch(/fixing everything/);
  });

  it("an empty machine is reported as nothing to grade", () => {
    const report = makeReport({ commands: 0 }); // no surface at all → empty
    const v = verdictFor(report);
    expect(v.sentence).toBe(
      "No loadable harness surface, so nothing to grade yet.",
    );
    expect(v.perRecommendation).toEqual([]);
  });
});

/**
 * Units that hold the trifecta only where the session lets them cost nothing,
 * so they are never the reason the verdict gives for a grade.
 */
describe("the verdict beside units that are shown and not charged", () => {
  it("counts the charged units only", () => {
    const v = verdictFor(
      reportWith([SESSION_TRIFECTA(6), FINDINGS["fence"](2)]),
    );
    // Guards: the headline blaming the grade on units that cost no points.
    expect(v.sentence).toContain(`2 ${pluralizeLabel(2, IGNORED)}`);
  });

  it("says nothing about them on a clean A", () => {
    const report = reportWith([SESSION_TRIFECTA(6)]);
    const v = verdictFor(report);
    // Guards: a repository with the harness's defaults losing points for them.
    expect(auditScore(report).overall).toBe(100);
    expect(v.lead).toBeNull();
    // Guards: "nothing flagged" printed over a ring that lists six units.
    expect(v.sentence).not.toBe(verdictFor(makeReport()).sentence);
  });
});

/**
 * The report shows the verdict as a headline (the first clause, no grade
 * letter) and a smaller line under it. Both come from the same decision as the
 * sentence, so a headline never names a different count.
 */
describe("the verdict's headline and detail", () => {
  it("a blocking finding: its count and label, the rest below", () => {
    const report = reportWith([
      SESSION_TRIFECTA(1),
      FINDINGS["frontmatter-value"](4),
    ]);
    const v = verdictFor(report);
    const count = /^[A-F]: (\d+) /.exec(v.sentence)?.[1];
    // Guards: a headline that still carries the clause after the first, or the grade letter.
    expect(v.headline).toMatch(/^\d/);
    expect(v.headline).not.toMatch(/[;:]/);
    expect(v.headline.startsWith(`${count ?? "-"} `)).toBe(true);
    // Guards: the "below a B" half lost when the headline was cut.
    expect(v.detail).toContain(`${String(v.pointsToNextGrade)} points`);
  });

  it("a headline that is the whole sentence has no detail", () => {
    const v = verdictFor(makeReport({ commands: 0 }));
    expect(v.headline).toBe(v.sentence);
    expect(v.detail).toBeNull();
  });

  it("a clean A drops the grade letter from the headline", () => {
    const v = verdictFor(makeReport());
    // Guards: "A: " leaking into a headline that sits beside the A ring.
    expect(v.headline).not.toMatch(/^A —/);
    expect(v.detail).not.toBeNull();
  });
});

/** A scan golden: `{ scan, audit }`, the scan being a ScanReport the test re-scores. */
function hasScan(x: unknown): x is { readonly scan: ScanReport } {
  return typeof x === "object" && x !== null && "scan" in x;
}

/** The ring whose findings hold `line`, if any. */
function ringHolding(score: ReturnType<typeof auditScore>, line: string) {
  return score.categories.find((c) => c.findings.includes(line));
}

describe("the headline and the first item under it name one finding", () => {
  it("the charged row opens its ring, before the free findings", () => {
    const report = reportWith([SESSION_TRIFECTA(6), FINDINGS["fence"](2)]);
    const v = verdictFor(report);
    // Guards: the ring opening on a line the verdict does not name, so the
    // report's first item and its headline disagree.
    expect(v.lead).not.toBeNull();
    expect(ringHolding(auditScore(report), v.lead ?? "")?.findings[0]).toBe(
      v.lead,
    );
    expect(v.lead).toMatch(/^2 skill headers /);
  });

  const GOLDEN = join(import.meta.dirname, "../test/golden/scan");
  const cases = readdirSync(GOLDEN).filter((f) => f.endsWith(".json"));
  it.each(cases)("%s", (file) => {
    const golden: unknown = JSON.parse(
      readFileSync(join(GOLDEN, file), "utf8"),
    );
    if (!hasScan(golden)) throw new Error(`${file}: no scan`);
    const { scan } = golden;
    const v = verdictFor(scan);
    if (v.lead === null) return;
    // Guards: a ring ranked apart from the verdict, on a real plugin.
    expect(ringHolding(auditScore(scan), v.lead)?.findings[0]).toBe(v.lead);
  });
});
