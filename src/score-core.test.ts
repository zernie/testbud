/**
 * The per-class cap (#1100): one repeated root cause costs at most what one
 * class of breakage costs, so N copies of a finding cannot floor a repo the
 * way 80 copies of one retired tool name used to (−640, Structure 0).
 */
import { afterEach, describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  CONFIDENT_BREAKAGE_CAP,
  SKILL_REFS_GRADED,
  W_CLASS_MAX,
  PRINTED_RINGS,
  W_DANGLING_REF,
  computeIntegrityScore,
  deductionCost,
  headline,
  ringDeductions,
  trifectaExposure,
  W_TRIFECTA,
} from "./score-core.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import { cleanupTmpDir } from "./core/test-utils.js";
import type { HarnessToScan } from "./scan-harnesses.js";
import {
  madeUp,
  ordersOf,
  REGISTERED,
  repoOnDisk,
  scanUnder,
  skillAt,
  skillText,
} from "./testing/shared-repo.test-support.js";
import { FINDINGS, reportWith } from "./score-fixtures.test-support.js";

const structureScore = (n: number): number =>
  computeIntegrityScore(
    ringDeductions(reportWith([FINDINGS["dead-tool"](n)])).Structure,
  ).score;

describe("a finding class is charged at most W_CLASS_MAX", () => {
  it("one finding still costs its full weight", () => {
    // Guards: the cap must not soften a single real breakage.
    expect(structureScore(1)).toBe(100 - W_DANGLING_REF);
  });

  it("many findings of one class cost the class cap, not n × weight", () => {
    // Guards: 80 copies of one root cause flooring the ring at 0 (#1100).
    expect(structureScore(80)).toBe(100 - W_CLASS_MAX);
    expect(structureScore(80)).toBeGreaterThan(0);
  });

  it("the cap is per class: two classes in one ring still add up", () => {
    const rows = ringDeductions(
      reportWith([FINDINGS["dead-tool"](80), FINDINGS["hook-block"](80)]),
    ).Structure;
    // Guards: a global cap that would hide a second, independent breakage.
    expect(computeIntegrityScore(rows).score).toBe(100 - 2 * W_CLASS_MAX);
  });

  it("the cost the ranking reads is the capped cost", () => {
    const row = ringDeductions(reportWith([FINDINGS["dead-tool"](80)]))
      .Structure.filter((d) => d.id === "dead-tool")
      .at(0);
    // Guards: the verdict ranking and the score disagreeing about a row's cost.
    expect(row && deductionCost(row)).toBe(W_CLASS_MAX);
  });

  it("one wrong name copied into many agents is one root cause", () => {
    const sameName = reportWith([
      {
        agents: Array.from({ length: 80 }, (_, i) => ({
          name: `a${String(i)}`,
          path: `agents/a${String(i)}.md`,
          tools: ["Read", "LS"],
          toolIssues: [{ tool: "LS" }],
          mcpToolIssues: [],
          disallowedToolIssues: [],
        })),
      },
    ]);
    const rows = ringDeductions(sameName).Structure;
    // Guards: 80 copies of one name charged as 80 defects (#1100), while
    // 80 DISTINCT dead names (the test above) still cost the full class cap.
    expect(computeIntegrityScore(rows).score).toBe(100 - W_DANGLING_REF);
  });

  it("a dead surface still caps the headline below the healthy band", () => {
    const h = headline(reportWith([FINDINGS["dead-tool"](1)]));
    // Guards: the per-class cap loosening the confident-breakage cap.
    expect(h.overall).toBe(CONFIDENT_BREAKAGE_CAP);
  });
});

describe("a near-miss sibling-skill name is never scored (#1106)", () => {
  it("charges nothing however many there are, until its precision is measured", () => {
    const r = reportWith([FINDINGS["skill-ref"](13)]);
    // Guards: an unmeasured fuzzy match entering the grade (measured-before-it-counts).
    expect(SKILL_REFS_GRADED).toBe(false);
    expect(headline(r).overall).toBe(100);
  });
});

describe("an undeclared plain MCP server is advisory (#1107)", () => {
  it("charges nothing: the server may come from the user's or project's config", () => {
    const r = reportWith([]);
    const withMcp = reportWith([
      {
        agents: [
          {
            name: "a",
            path: "agents/a.md",
            tools: ["mcp__context7__get"],
            toolIssues: [],
            mcpToolIssues: [{ tool: "mcp__context7__get", server: "context7" }],
            disallowedToolIssues: [],
          },
        ],
      },
    ]);
    // Guards: a run-time-resolvable name scored as provably dead (#1107).
    expect(headline(withMcp).overall).toBe(headline(r).overall);
    expect(headline(withMcp).cap.kind).toBe("none");
  });
});

describe("the class cap on a row's own points", () => {
  it("caps a points override like any other cost", () => {
    // Guards: the cap holds for every way a row computes its cost, so a
    // future `points` row cannot cost more than one class may.
    expect(
      deductionCost({
        id: "trifecta-session",
        n: 1,
        weight: 0,
        points: W_CLASS_MAX + 40,
        label: "x",
        caps: false,
      }),
    ).toBe(W_CLASS_MAX);
  });
});

describe("the report view groups the rings as the CLI does", () => {
  it("packages/report-view's printed-rings.json equals PRINTED_RINGS", () => {
    const mirror: unknown = JSON.parse(
      readFileSync(
        new URL(
          "../packages/report-view/src/printed-rings.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    // Guards: the HTML report grouping rings one way while the terminal, the
    // grade line and the PR comment group them another.
    expect(mirror).toEqual(PRINTED_RINGS);
  });
});

// ─── the trifecta, charged under the harness it is worst under ─────────────────

/** Whether a skill's own frontmatter can close a leg under this harness. */
const fences = (h: HarnessToScan): boolean =>
  h.dialect.skillFrontmatterKeys.includes("disallowed-tools");

/** `exposed` skills that pre-approve a leg and `clean` ones that close one. */
const skillsOf = (
  h: HarnessToScan,
  { exposed, clean }: { readonly exposed: number; readonly clean: number },
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Array.from({ length: exposed + clean }, (_, i) => {
      const name = `${h.layout.name}-${String(i)}`;
      const line =
        i < exposed
          ? "allowed-tools: Read, Bash\n"
          : "disallowed-tools: WebFetch, WebSearch, Bash\n";
      return [skillAt(h, name).file, skillText(name, line)];
    }),
  );

describe("the trifecta of a repository several harnesses read", () => {
  let dir = "";
  afterEach(() => {
    cleanupTmpDir(dir);
  });
  const charged = (harnesses: NonEmpty<HarnessToScan>) =>
    trifectaExposure(scanUnder(dir, harnesses));

  for (const h of REGISTERED.filter(fences))
    for (const other of [...REGISTERED, madeUp(h, "extra")].filter(
      (o) => o !== h,
    ))
      it(`clean ${other.layout.name} skills do not dilute one exposed under ${h.layout.name}`, () => {
        // Guards: a share taken over both harnesses' skills, so adding a harness improves the grade.
        dir = repoOnDisk({
          files: {
            ...skillsOf(h, { exposed: 1, clean: 1 }),
            ...skillsOf(other, { exposed: 0, clean: 4 }),
          },
        });
        expect(charged([h]).penalty).toBe(W_TRIFECTA);
        for (const order of ordersOf([h, other]))
          expect(charged(order)).toEqual(charged([h]));
      });

  for (const h of REGISTERED.filter(fences))
    it(`the worst of three charges is the one charged, under ${h.layout.name}'s rules`, () => {
      // Guards: the charges summed, averaged, or taken from the first or last harness.
      const mild = madeUp(h, "mild");
      const worst = madeUp(h, "worst");
      const clean = madeUp(h, "clean");
      dir = repoOnDisk({
        files: {
          ...skillsOf(mild, { exposed: 1, clean: 5 }),
          ...skillsOf(worst, { exposed: 2, clean: 1 }),
          ...skillsOf(clean, { exposed: 0, clean: 4 }),
        },
      });
      expect(charged([mild]).penalty).toBeLessThan(charged([worst]).penalty);
      for (const order of ordersOf([mild, worst, clean]))
        expect(charged(order)).toEqual(charged([worst]));
    });
});
