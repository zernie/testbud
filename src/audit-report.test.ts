/**
 * AuditReport contract suite (vitest, no fs/model): buildAuditReport assembles a
 * versioned report from a ScanReport — the upload/CI boundary. Pure (no clock):
 * `generatedAt` is the CLI's job, never the builder's, so the embedded-in-HTML
 * form stays deterministic.
 */
import { describe, it, expect } from "vitest";
import {
  buildAuditReport,
  buildLeaderboardReport,
  buildMarketplaceReport,
  AUDIT_SCHEMA_VERSION,
} from "./audit-report.js";
import type { HarnessScan, ScanReport } from "./scan.js";
import {
  FIXTURE_HARNESS,
  mergedReport,
  oneHarnessReport,
} from "./testing/one-harness-report.test-support.js";
import type { MarketplaceInfo } from "./marketplace.js";
import type { PluginScore } from "./score-report.js";
import { applyRules, type FilteredScan } from "./core/apply-rules.js";
import { defineRule, type RuleSet, type ScanInput } from "./core/rule.js";
import { RULE_SET } from "./rules/index.js";
import { byDefaults } from "./overrides.js";

/** A scan as `audit` shows it under the shipped defaults (`applyRules`). */
const shown = <S extends ScanInput>(scan: S) => byDefaults(RULE_SET, scan);

const makeReport = (
  over: Partial<HarnessScan> = {},
): FilteredScan<ScanReport> =>
  shown(oneHarnessReport({ dir: "/x/demo", commands: 1, ...over }));

/** A repository two harnesses read, whose one skill the second does not load. */
function twoHarnesses(): FilteredScan<ScanReport> {
  const skill: HarnessScan["skills"][number] = {
    name: "a",
    path: "skills/a/SKILL.md",
    hasDescription: true,
    allowedTools: [],
    userInvoked: true,
    resourceIssues: [],
    trifecta: null,
    leftOut: null,
    fenceIssue: null,
  };
  return shown(
    mergedReport([
      [FIXTURE_HARNESS, { skills: [skill] }],
      ["other-harness", {}],
    ]),
  );
}

describe("buildAuditReport", () => {
  it("stamps a versioned, self-describing meta (no clock in the pure builder)", () => {
    const r = buildAuditReport(makeReport(), {
      testbudVersion: "9.9.9",
    });
    expect(r.meta.schemaVersion).toBe(AUDIT_SCHEMA_VERSION);
    expect(r.meta.tool).toBe("testbud");
    expect(r.meta.testbudVersion).toBe("9.9.9");
    expect(r.meta.dir).toBe("/x/demo");
    expect(r.meta.generatedAt).toBeUndefined(); // CLI's job, not the builder's
  });

  it("names every harness the repository was read under, what was read, and why", () => {
    const r = buildAuditReport(twoHarnesses(), {
      harnessBasis: { [FIXTURE_HARNESS]: "its settings file" },
      testbudVersion: "1.0.0",
    });
    // Guards: a harness left out of the report's account of the run, or one
    // harness's counts or basis printed for another.
    expect(
      r.meta.harnesses.map((h) => [h.name, h.basis, h.read.skills]),
    ).toEqual([
      [FIXTURE_HARNESS, "its settings file", 1],
      ["other-harness", undefined, 0],
    ]);
    // The inventory is of the repository, not of one harness.
    expect(r.inventory.skills).toBe(1);
  });

  it("carries the category score + the inventory", () => {
    const r = buildAuditReport(
      makeReport({ untested: 3, commands: 2, mcp: true }),
      { testbudVersion: "1.0.0" },
    );
    expect(r.score.categories.length).toBe(6); // + the Evaluated ring
    expect(typeof r.score.overall).toBe("number");
    expect(r.inventory).toEqual({
      skills: 0,
      agents: 0,
      hooks: 0,
      commands: 2,
      mcp: true,
      untested: 3,
      untestedHarness: 0,
      unevaluated: 0,
      outputStyles: "not-supported",
      coverageEvidence: { executed: 0, colocated: 0, configured: 0 },
    });
  });

  it("the inventory carries BOTH tiers when the scan split them", () => {
    // Same repo, two different gaps at two different costs — a consumer must be
    // able to tell "has harnesses, no evals" from "has neither".
    const r = buildAuditReport(
      makeReport({ untested: 1, untestedHarness: 1, unevaluated: 4 }),
      { testbudVersion: "1.0.0" },
    );
    expect(r.inventory.untestedHarness).toBe(1);
    expect(r.inventory.unevaluated).toBe(4);
  });

  it("🔴 the JSON distinguishes `not measured` from a measured 0 on Evaluated", () => {
    const report = makeReport({ evaluable: 4, unevaluated: 4 });
    const opts = { testbudVersion: "1.0.0" };
    const evalRing = (firingMeasured: boolean) =>
      buildAuditReport(report, {
        ...opts,
        firingMeasured,
      }).score.categories.find((c) => c.key === "Evaluated");

    // Headless read: the firing question was never asked. The wire shape has to
    // SAY that — a 0 here would report the absence of a check as its result.
    expect(evalRing(false)?.score).toBeNull();
    expect(evalRing(false)?.notMeasured).toBe(true);

    // The firing tier ran and found nothing covered: an earned, literal 0.
    expect(evalRing(true)?.score).toBe(0);
    expect(evalRing(true)?.notMeasured).toBeUndefined();

    // And the two serialize differently — the distinction survives the wire.
    expect(JSON.stringify(evalRing(false))).not.toBe(
      JSON.stringify(evalRing(true)),
    );
  });

  it("includes the deterministic recommendations (a typo'd tool → a fix)", () => {
    const report = makeReport({
      agents: [
        {
          name: "rev",
          tools: ["Reed"],
          toolIssues: [
            { tool: "Reed", suggestion: "Read", verdict: "unrecognised" },
          ],
          mcpToolIssues: [],
          disallowedToolIssues: [],
        },
      ] as unknown as ScanReport["agents"],
    });
    const r = buildAuditReport(report, {
      testbudVersion: "1.0.0",
    });
    expect(r.recommendations.length).toBeGreaterThan(0);
    expect(r.recommendations[0].surface).toBe("rev");
  });

  it("omits `adoptable` when there are no un-spec'd surfaces", () => {
    const r = buildAuditReport(makeReport(), {
      testbudVersion: "1.0.0",
    });
    expect(r.adoptable).toBeUndefined();
    const r2 = buildAuditReport(makeReport(), {
      testbudVersion: "1.0.0",
      adoptableSurfaces: [],
    });
    expect(r2.adoptable).toBeUndefined();
  });

  it("carries adoptable surfaces + the create-all + per-surface commands", () => {
    const r = buildAuditReport(makeReport(), {
      testbudVersion: "1.0.0",
      adoptableSurfaces: ["skills/foo/SKILL.md", "agents/bar.md"],
    });
    expect(r.adoptable).toBeDefined();
    expect(r.adoptable?.createAllCommand).toBe("npx testbud init");
    expect(r.adoptable?.surfaces).toEqual([
      {
        path: "skills/foo/SKILL.md",
        command: "npx testbud init --target=skills/foo/SKILL.md",
      },
      {
        path: "agents/bar.md",
        command: "npx testbud init --target=agents/bar.md",
      },
    ]);
  });

  it("is JSON-serializable round-trip (it IS the wire format)", () => {
    const r = buildAuditReport(makeReport(), {
      testbudVersion: "1.0.0",
    });
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });

  // Contract pin — the shared report view (packages/report-view/src/schema.ts)
  // mirrors this shape by hand and builds independently, so a field added/removed
  // here without updating the mirror would silently break the report. This pins
  // the wire shape so the change is CAUGHT; when it fails, update the mirror too.
  it("pins the AuditReport wire shape (mirror packages/report-view/src/schema.ts on change)", () => {
    const r = buildAuditReport(
      makeReport({
        agents: [
          {
            name: "a",
            tools: ["X"],
            toolIssues: [
              { tool: "X", suggestion: "Y", verdict: "unrecognised" },
            ],
            mcpToolIssues: [],
            disallowedToolIssues: [],
          },
        ] as unknown as ScanReport["agents"],
      }),
      { testbudVersion: "1.0.0" },
    );
    expect(Object.keys(r).sort()).toEqual([
      "coverage",
      "findings",
      "inventory",
      "meta",
      "recommendations",
      "score",
      "verdict",
    ]);
    expect(Object.keys(r.verdict).sort()).toEqual([
      "detail",
      "fixesToNextGrade",
      "grade",
      "headline",
      "lead",
      "perRecommendation",
      "pointsToNextGrade",
      "sentence",
    ]);
    expect(Object.keys(r.meta).sort()).toEqual([
      "dir",
      "harnesses",
      "kind",
      "schemaVersion",
      "testbudVersion",
      "tool",
    ]);
    // Guards: the report-view mirror missing a field the CLI now emits — the
    // fixture's dead tool binds the cap (`score.cap`) and marks its ring.
    expect(Object.keys(r.score).sort()).toEqual([
      "cap",
      "categories",
      "empty",
      "grade",
      "instructionsOnly",
      "overall",
    ]);
    expect(
      Object.keys(r.score.cap ?? {}).sort((x, y) => x.localeCompare(y)),
    ).toEqual(["at", "summed"]);
    expect(Object.keys(r.score.categories[0]).sort()).toEqual([
      "findings",
      "key",
      "score",
      "weight",
    ]);
    expect(
      Object.keys(
        r.score.categories.find((c) => c.key === "Structure") ?? {},
      ).sort((x, y) => x.localeCompare(y)),
    ).toEqual(["deadSurface", "findings", "key", "score", "weight"]);
    expect(Object.keys(r.recommendations[0]).sort()).toEqual([
      "action",
      "confidence",
      "detector",
      "fix",
      "harnesses",
      "rationale",
      "surface",
    ]);
    expect(Object.keys(r.inventory).sort()).toEqual([
      "agents",
      "commands",
      "coverageEvidence",
      "hooks",
      "mcp",
      "outputStyles",
      "skills",
      "unevaluated",
      "untested",
      "untestedHarness",
    ]);
    // …and the ring's third state adds exactly one key to a CategoryScore.
    const notMeasured = buildAuditReport(
      makeReport({ evaluable: 1, unevaluated: 1 }),
      { testbudVersion: "1.0.0" },
    ).score.categories.find((c) => c.key === "Evaluated");
    expect(Object.keys(notMeasured ?? {}).sort()).toEqual([
      "advisory",
      "findings",
      "key",
      "notMeasured",
      "score",
      "weight",
    ]);
  });

  it("carries the observations summary when provided (additive/optional)", () => {
    const r = buildAuditReport(makeReport({}), {
      testbudVersion: "1.0.0",
      observations: {
        total: 2,
        counts: [{ kind: "hook", count: 2 }],
        denials: 1,
        recentDenials: [{ label: "hook no-force-push", reason: "blocked" }],
      },
    });
    expect(r.observations?.total).toBe(2);
    expect(r.observations?.recentDenials[0].label).toBe("hook no-force-push");
  });
});

describe("buildLeaderboardReport / buildMarketplaceReport", () => {
  const plugin = (name: string, score: number): PluginScore =>
    ({
      dir: `/x/${name}`,
      name,
      score,
      grade: "A",
      issues: [],
      report: makeReport(),
    }) as PluginScore;

  it("wraps leaderboard scores in a versioned, self-describing envelope (not a bare array)", () => {
    const r = buildLeaderboardReport([plugin("a", 100), plugin("b", 95)], {
      testbudVersion: "9.9.9",
      dir: "/x/market",
    });
    // The fix: a multi-plugin `audit --json` is a versioned OBJECT, never a raw array.
    expect(Array.isArray(r)).toBe(false);
    expect(r.meta.schemaVersion).toBe(AUDIT_SCHEMA_VERSION);
    expect(r.meta.tool).toBe("testbud");
    expect(r.meta.kind).toBe("leaderboard");
    expect(r.meta.testbudVersion).toBe("9.9.9");
    expect(r.meta.dir).toBe("/x/market");
    expect(r.meta.generatedAt).toBeUndefined(); // pure builder, no clock
    expect(r.plugins.map((p) => p.name)).toEqual(["a", "b"]);
  });

  it("wraps a curated marketplace inventory in a versioned envelope", () => {
    const mp: MarketplaceInfo = {
      name: "curated",
      onDisk: [],
      external: 2,
      total: 2,
    };
    const r = buildMarketplaceReport(mp, {
      testbudVersion: "9.9.9",
      dir: "/x/curated",
    });
    expect(r.meta.kind).toBe("marketplace");
    expect(r.meta.schemaVersion).toBe(AUDIT_SCHEMA_VERSION);
    expect(r.marketplace.total).toBe(2);
    expect(r.marketplace.onDisk).toEqual([]);
  });
});

describe("the inventory's output styles", () => {
  const inventory = (outputStyles: ScanReport["outputStyles"]) =>
    buildAuditReport(makeReport({ outputStyles }), {
      testbudVersion: "9.9.9",
    }).inventory;

  it("carries the count", () => {
    expect(inventory(2).outputStyles).toBe(2);
  });

  it("says when the harness has none", () => {
    expect(inventory("not-supported").outputStyles).toBe("not-supported");
  });

  it("leaves the field out for zero, so a report without styles is unchanged", () => {
    expect("outputStyles" in inventory(0)).toBe(false);
  });
});

// An UNGRADED group: the report shows its rules' findings in a block of its
// own and NOTHING graded moves — score, verdict and fixes are the same as for
// the identical scan with no findings at all. A fixture rule and group: what is
// under test is the report, not a shipped rule.
describe("buildAuditReport — ungraded group findings", () => {
  const flagged = defineRule({
    id: "fixture-flagged",
    group: "shown",
    bucket: "external-decidable",
    surface: ["skill"],
    defaultSeverity: "off",
    cure: "edit",
    summary: "flags every skill",
    detector: "fixture",
    weights: "free",
    runs: "per-plugin",
    findings: () => [
      {
        kind: "finding" as const,
        harnesses: ["reads-it"] as const,
        path: "skills/pdf/SKILL.md",
        subject: "pdf",
        message: "flagged",
      },
    ],
  });
  const set: RuleSet = {
    rules: [flagged],
    groups: { shown: { graded: false, label: "Shown", blurb: "Never." } },
    prices: {},
  };
  const scan = makeReport();
  const opts = { testbudVersion: "1.0.0" };
  const sw = (on: boolean) => ({ mayFire: () => on, firesAt: () => on });

  it("is absent when no rule of the group is on", () => {
    const r = buildAuditReport(applyRules(set, sw(false), scan), opts);
    expect(r.ungraded).toBeUndefined();
  });

  it("is a separate block when on — and the score, verdict and fixes do not move", () => {
    const on = buildAuditReport(applyRules(set, sw(true), scan), opts);
    const off = buildAuditReport(applyRules(set, sw(false), scan), opts);
    expect(on.ungraded).toEqual([
      {
        group: "shown",
        label: "Shown",
        blurb: "Never.",
        rules: [
          {
            rule: flagged.id,
            findings: [
              {
                kind: "finding",
                harnesses: ["reads-it"],
                path: "skills/pdf/SKILL.md",
                subject: "pdf",
                message: "flagged",
              },
            ],
          },
        ],
      },
    ]);
    expect(on.score).toEqual(off.score);
    expect(on.verdict).toEqual(off.verdict);
    expect(on.recommendations).toEqual(off.recommendations);
  });
});

describe("buildAuditReport — contextCost", () => {
  const weight: NonNullable<HarnessScan["instructionWeight"]> = {
    unit: "bytes",
    limit: 32768,
    onExceed: "truncates",
    files: [
      { path: "INSTRUCTIONS.md", size: 100, role: "root", scope: "repo" },
      { path: "LOCAL.md", size: 7, role: "root", scope: "local" },
    ],
    committedTotal: 100,
    effectiveTotal: 107,
    overBy: null,
    unreadImports: [],
    unweighedPatterns: [],
    redirects: [],
  };

  it("carries every part, its state, and the committed files only", () => {
    const r = buildAuditReport(
      makeReport({
        instructionWeight: weight,
        alwaysLoaded: {
          unit: "bytes",
          instructions: 100,
          outputStyle: { kind: "not-supported" },
          skillListing: {
            kind: "counted",
            total: 40,
            files: [{ path: "skills/a/SKILL.md", size: 40 }],
          },
          total: 140,
          skillListingLimit: { kind: "not-modelled" },
        },
      }),
      { testbudVersion: "1.0.0" },
    );
    expect(r.meta.schemaVersion).toBe(AUDIT_SCHEMA_VERSION);
    expect(r.contextCost).toEqual([
      {
        harness: FIXTURE_HARNESS,
        alwaysLoaded: {
          unit: "bytes",
          total: 140,
          parts: [
            {
              part: "instructions",
              kind: "counted",
              total: 100,
              files: [{ path: "INSTRUCTIONS.md", size: 100 }],
            },
            { part: "output-style", kind: "not-supported" },
            {
              part: "skill-listing",
              kind: "counted",
              total: 40,
              files: [{ path: "skills/a/SKILL.md", size: 40 }],
            },
          ],
        },
      },
    ]);
  });

  it("names an unresolved style and leaves the field off when nothing was weighed", () => {
    const r = buildAuditReport(
      makeReport({
        instructionWeight: weight,
        alwaysLoaded: {
          unit: "bytes",
          instructions: 100,
          outputStyle: { kind: "unresolved", name: "Terse" },
          skillListing: { kind: "not-modelled" },
          total: 100,
          skillListingLimit: { kind: "not-modelled" },
        },
      }),
      { testbudVersion: "1.0.0" },
    );
    expect(r.contextCost?.[0].alwaysLoaded.parts.slice(1)).toEqual([
      { part: "output-style", kind: "unresolved", name: "Terse" },
      { part: "skill-listing", kind: "not-modelled" },
    ]);
    const none = buildAuditReport(makeReport(), {
      testbudVersion: "1.0.0",
    });
    expect("contextCost" in none).toBe(false);
  });
});
