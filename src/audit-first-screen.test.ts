/**
 * The first screen of a plain `audit` (`src/audit-first-screen.ts`): what is
 * held here is that it leaves nothing behind silently and speaks plainly. A
 * severe alert (an over-budget instruction file) is a line of it, every other
 * alert is counted on one line naming `--verbose` (R4), the footer counts the
 * fixes it does not show and names where they are (R5), a fix carries no ring
 * or "Note" prefix, and the grade's arithmetic is left to `--verbose`. Which
 * fixes it picks is `audit-fix-first.test.ts`; their words are
 * `audit-fix-brief.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { formatFirstScreen } from "./audit-first-screen.js";
import { wiringChecked } from "./audit-wiring-claim.js";
import { fixFirst, fixSlots } from "./audit-fix-first.js";
import { buildAuditReport } from "./audit-report.js";
import { formatAuditScore, gradeDerivation } from "./audit-score.js";
import { auditScore, graded } from "./testing/graded.test-support.js";
import { gradedView, type FilteredScan } from "./core/apply-rules.js";
import { diskView } from "./host/disk-view.io.js";
import { auditAlertList, type AuditAlert, type ScanReport } from "./scan.js";
import {
  FINDINGS,
  reportWith,
  SESSION_TRIFECTA,
  PARTLY_APPROVED,
  UNASKED_TRIFECTA,
} from "./score-fixtures.test-support.js";
import {
  PRINTED_COVERAGE,
  PRINTED_RINGS,
  printedLabelOf,
} from "./score-core.js";
import * as row from "./audit-ring-row.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { scanOne } from "./testing/scan-one.test-support.js";
import { projectHome } from "./core/layout-lists.js";
import { RULE_SET } from "./rules/index.js";
import { byDefaults } from "./overrides.js";

/** One MCP server at a key path of a config file. */
const serverUnder = (key: readonly string[]): Record<string, unknown> =>
  key.reduceRight<Record<string, unknown>>((inner, k) => ({ [k]: inner }), {
    docs: { command: "docs" },
  });

/**
 * R4: an alert never vanishes silently. A real scan of a directory whose
 * instruction file is over the harness's budget and which declares an MCP
 * config (a loader warning on every harness).
 */
sharedSuite("the first screen keeps every alert", (adapter) => {
  it("an over-budget instruction file prints, a loader warning is counted", () => {
    const { layout, dialect } = adapter;
    const dir = mkdtempSync(join(tmpdir(), "testbud-first-screen-"));
    try {
      const write = (rel: string, text: string): void => {
        mkdirSync(dirname(join(dir, rel)), { recursive: true });
        writeFileSync(join(dir, rel), text);
      };
      write(layout.instructionFile, `# Rules\n${"word ".repeat(30_000)}`);
      const manifests = layout.manifests.map((m) => m.path);
      layout.mcpFiles
        .filter((f) => !manifests.includes(f.path))
        .forEach(({ path, key, codec }) => {
          write(path, codec.render(serverUnder(key)));
        });
      const scan = byDefaults(
        RULE_SET,
        scanOne(diskView(dir), { layout, dialect }),
      );
      const out = formatFirstScreen({
        name: "repo",
        report: buildAuditReport(scan, {
          testbudVersion: "0.0.0-test",
        }),
        scan: gradedView(scan),
        alerts: auditAlertList(scan),
        fullReport: null,
      });
      // The fixture is what it claims: a warning and a budget overrun.
      expect(scan.warnings.length).toBeGreaterThan(0);
      const over = scan.harnesses[0].instructionWeight?.overBy ?? 0;
      expect(over).toBeGreaterThan(0);
      // Guards: a loader warning dropped from the first screen without a count (R4).
      const counted = auditAlertList(scan).filter((a) => a.shown === "counted");
      expect(counted.length).toBeGreaterThanOrEqual(scan.warnings.length);
      expect(pointerOf(out)).toContain(String(counted.length));
      // Guards: the over-budget figure only `--verbose` prints (R4).
      expect(out).toContain(over.toLocaleString("en-US"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

it("the other setups are a block of their own, or no line at all", () => {
  const plain = screenOf(reportWith([]));
  const beside = screenOf(reportWith([]), [], ["Also here:", "  kit"]);
  const added = beside.split("\n").filter((l) => !plain.includes(l));
  // Guards: the block run into the lines around it, or left off.
  expect(added).toEqual(["  Also here:", "    kit"]);
  expect(beside).toContain("\n\n  Also here:\n    kit\n\n");
});

/** The one line that counts the alerts left to `--verbose`, if any. */
const pointerOf = (out: string): string | undefined =>
  out.split("\n").find((l) => l.includes("--verbose") && l.includes("ℹ"));

/** A first screen over a report with these graded findings. */
function screenOf(
  r: ReturnType<typeof reportWith>,
  alerts: readonly AuditAlert[] = [],
  beside?: readonly string[],
): string {
  return formatFirstScreen({
    beside,
    name: "repo",
    report: {
      score: auditScore(r),
      inventory: {
        skills: 3,
        agents: 0,
        hooks: 2,
        commands: 0,
        mcp: false,
        untested: 0,
        untestedHarness: 0,
        unevaluated: 0,
      },
    },
    scan: graded(r),
    alerts,
    fullReport: null,
  });
}

it("alerts: a severe one keeps its line, the rest are one counted pointer", () => {
  const r = reportWith([]);
  const alerts: readonly AuditAlert[] = [
    { line: "⚠ severe thing", shown: "own-line" },
    { line: "⚠ loader note one", shown: "counted" },
    { line: "ℹ loader note two", shown: "counted" },
  ];
  const out = screenOf(r, alerts);
  // Guards: a severe alert folded away (R4).
  expect(out).toContain("⚠ severe thing");
  // Guards: a minor alert printed in full, spending the first screen.
  expect(out).not.toContain("loader note one");
  // Guards: minor alerts vanishing with no pointer to where they are (R4).
  expect(pointerOf(out)).toContain("2 info findings, not graded");
  // Guards: the singular pointer losing its agreement, or running past the first screen.
  const one = pointerOf(screenOf(r, alerts.slice(0, 2)));
  expect(one).toContain("1 info finding, not graded");
  expect(one?.length).toBeLessThanOrEqual(64);
  // Guards: a pointer printed when nothing was folded away.
  expect(pointerOf(screenOf(r, alerts.slice(0, 1)))).toBeUndefined();
});

it("speaks plainly: no ring or Note prefix, counts by kind, zero counts left out", () => {
  const r = reportWith([
    UNASKED_TRIFECTA(2),
    SESSION_TRIFECTA(1),
    FINDINGS["dead-tool"](1),
  ]);
  const out = screenOf(r);
  const items = out.split("\n").filter((l) => /^ {2}\d+\. /.test(l));
  expect(items.length).toBeGreaterThan(0);
  // Guards: the "Safety:" / "Note:" prefix jargon on a fix, for every printed ring name.
  for (const l of items)
    for (const prefix of [...PRINTED_RINGS.map((r) => r.label), "Note"])
      expect(l.replace(/^ {2}\d+\. /, "").startsWith(`${prefix}:`), l).toBe(
        false,
      );
  // Guards: "units" instead of the kind the finding is about.
  for (const l of items) expect(l).not.toMatch(/\bunits?\b/);
  // Guards: the Safety row counting the skill that leaks only where the
  // session lets it.
  expect(out).toContain("⚠ 2 skills could leak data without asking");
  // Guards: a zero count in the inventory line.
  expect(out).not.toMatch(/\b0 (agents|commands)\b/);
});

describe("the Safety row beside free findings", () => {
  const safetyRow = (r: ScanReport): string | undefined =>
    screenOf(r)
      .split("\n")
      .find((l) => l.trimStart().startsWith(printedLabelOf("Safety")));

  it("says a leak needs your yes only when no skill approves a tool in advance", () => {
    expect(safetyRow(reportWith([SESSION_TRIFECTA(2)]))).toContain(
      row.SAFETY_NOTHING_UNASKED,
    );
  });

  it.each([
    ["all three legs", UNASKED_TRIFECTA(1)],
    ["some of them, as `Bash(gh:*)` does", PARTLY_APPROVED(1)],
  ])("does not call a skill safe that approves %s", (_, found) => {
    const said = safetyRow(reportWith([found, SESSION_TRIFECTA(2)]));
    // Guards: "nothing here can leak data without asking" over a skill that may.
    expect(said).toMatch(/1 skill .* without asking/);
    expect(said).not.toContain("✓");
  });
});

it("the grade's arithmetic is in --verbose, not on the first screen", () => {
  const r = reportWith([FINDINGS["fence"](2)]);
  const derivation = gradeDerivation(auditScore(r));
  expect(derivation).not.toBeNull();
  // Guards: the derivation line back on the first screen.
  expect(screenOf(r)).not.toContain(derivation ?? "");
  // Guards: the derivation lost from the full report too.
  expect(formatAuditScore(auditScore(r))).toContain(derivation ?? "");
});

it("the footer counts the fixes left out and names where they are", () => {
  const r = reportWith([
    FINDINGS["fence"](1),
    FINDINGS["dead-tool"](1),
    FINDINGS["disallowed-typo"](1),
    FINDINGS["missing-hook"](1),
  ]);
  const score = auditScore(r);
  const { more } = fixFirst(fixSlots(graded(r), score));
  expect(more).toBeGreaterThan(0);
  const out = formatFirstScreen({
    name: "repo",
    report: {
      score,
      inventory: {
        skills: 1,
        agents: 1,
        hooks: 1,
        commands: 0,
        mcp: false,
        untested: 0,
        untestedHarness: 0,
        unevaluated: 0,
      },
    },
    scan: graded(r),
    alerts: [],
    fullReport: "out/report.html",
  });
  // Guards: the footer is the only place the rest is counted and found (R5).
  expect(out).toContain(`+${String(more)}`);
  expect(out).toContain("out/report.html");
});

it("the Tests & evals row never invents a denominator and never reads as failing", () => {
  // Two untested surfaces, but nothing an eval could reach: no `X of T` holds.
  const r = {
    ...reportWith([]),
    evaluable: 0,
    untested: 2,
    untestedHarness: 2,
  };
  const out = formatFirstScreen({
    name: "repo",
    report: {
      score: auditScore(r),
      inventory: {
        skills: 2,
        agents: 0,
        hooks: 0,
        commands: 0,
        mcp: false,
        untested: 2,
        untestedHarness: 2,
        unevaluated: 2,
      },
    },
    scan: graded(r),
    alerts: [],
    fullReport: null,
  });
  const row = out
    .split("\n")
    .find((l) => l.startsWith(`  ${PRINTED_COVERAGE.label} `));
  // Guards: a zero denominator printed as "0 of 0 tested" over a real gap.
  expect(row).not.toMatch(/ of 0\b|\/0\b/);
  // Guards: an advisory row drawn with a failing glyph (owner decision 3).
  expect(row).toContain("○");
  expect(row).not.toMatch(/[✗⚠]/);
});

it("the Tests & evals row keeps the placement-only caveat when no run is on record", () => {
  const base = {
    ...reportWith([]),
    evaluable: 2,
    untested: 0,
    untestedHarness: 0,
  };
  const row = (scan: ScanReport) =>
    formatFirstScreen({
      name: "repo",
      report: {
        score: auditScore(scan),
        inventory: {
          skills: 2,
          agents: 0,
          hooks: 0,
          commands: 0,
          mcp: false,
          untested: 0,
          untestedHarness: 0,
          unevaluated: 0,
        },
      },
      scan: graded(scan),
      alerts: [],
      fullReport: null,
    })
      .split("\n")
      .find((l) => l.startsWith(`  ${PRINTED_COVERAGE.label} `));
  const placed = {
    ...base,
    coverageEvidence: { executed: 0, colocated: 2, configured: 0 },
  };
  const ran = {
    ...base,
    coverageEvidence: { executed: 1, colocated: 1, configured: 0 },
  };
  // Guards: coverage by file placement alone reading as plain "tested" (Codex on #1209).
  expect(row(placed)).toMatch(/tested, not run/);
  // Guards: the caveat printed once any run exists, as the Tested ring stays quiet then.
  expect(row(ran)).not.toMatch(/tested, not run/);
});

/** A real scan's first screen for a repo holding `files` (path → text). */
function scannedScreen(
  adapter: Parameters<Parameters<typeof sharedSuite>[1]>[0],
  files: Readonly<Record<string, string>>,
): { readonly out: string; readonly checked: readonly string[] } {
  const { layout, dialect } = adapter;
  const dir = mkdtempSync(join(tmpdir(), "testbud-all-clear-"));
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    const scan = byDefaults(
      RULE_SET,
      scanOne(diskView(dir), { layout, dialect }),
    );
    const out = formatFirstScreen({
      name: "repo",
      report: buildAuditReport(scan, {
        testbudVersion: "0.0.0-test",
      }),
      scan: gradedView(scan),
      alerts: auditAlertList(scan),
      fullReport: null,
    });
    return { out, checked: wiringChecked(gradedView(scan)) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * B1 and #1244: an all-clear claims only the checks that ran. The instruction
 * file names a missing prose path, an npm script and a shell script, none of
 * which a plain audit checks.
 */
sharedSuite(
  "the Integrity all-clear claims only what it checked",
  (adapter) => {
    const prose =
      "# Rules\n\nRun `npm run nope` and `scripts/lint.sh`; see src/main.ts.\n";
    it("an instruction file alone is not scored and never reads as all clear", () => {
      const { out } = scannedScreen(adapter, {
        [adapter.layout.instructionFile]: prose,
      });
      // Guards: a repo whose references went unchecked graded A 100 (#1244).
      expect(out.split("\n")[0]).toMatch(/not scored/);
      // Guards: "Nothing broken found" or a ✓ ring over zero checked references.
      expect(out).not.toMatch(/✓|Nothing broken found/);
      const integrity = ringRows(out).find((r) => r.includes("Integrity"));
      expect(integrity).toMatch(/not measured/);
    });
    it("beside a skill, the all-clear says it covers only what was checked", () => {
      const skill = join(
        projectHome(adapter.layout, "skill") ?? "skills",
        "notes",
      );
      const { out, checked } = scannedScreen(adapter, {
        [adapter.layout.instructionFile]: prose,
        [join(skill, "SKILL.md")]:
          "---\nname: notes\ndescription: Summarise the meeting notes in this folder when asked for a recap.\nallowed-tools: Read\ndisallowed-tools: WebFetch, WebSearch, Bash\n---\n\nRead the notes.\n",
      });
      const clear = ringRows(out).find((r) => r.includes("✓"));
      expect(clear).toBeDefined();
      // Guards: an all-clear claiming files and scripts no check read (B1).
      expect(clear).not.toMatch(/\bevery file\b|\bfile, tool\b|\band script\b/);
      for (const noun of checked) expect(clear).toContain(noun);
      // Guards: the closing line covering the instruction file's references (#1244).
      expect(out).toMatch(/Nothing broken found in what was checked\./);
    });
  },
);

/** The ring rows of a first screen: every line that starts with a printed ring's name. */
const ringRows = (out: string): readonly string[] =>
  out
    .split("\n")
    .filter((l) => PRINTED_RINGS.some((r) => l.startsWith(`  ${r.label} `)));

/**
 * The first screen of `scan` with tests found only by placement and evals measured,
 * one surface short of `evaluable`: the widest Tests & evals row at that count.
 */
const widestCoverageScreen = (
  scan: FilteredScan<ScanReport>,
  evaluable: number,
): string => {
  const wide = {
    ...scan,
    evaluable,
    untested: 1,
    untestedHarness: 1,
    unevaluated: 1,
    coverageEvidence: { executed: 0, colocated: evaluable - 1, configured: 0 },
  };
  const report = buildAuditReport(wide, {
    testbudVersion: "0.0.0-test",
  });
  return formatFirstScreen({
    name: "repo",
    report,
    scan: graded(wide),
    alerts: [],
    fullReport: null,
  });
};

sharedSuite("every ring row fits the first screen", (adapter) => {
  it("the all-clear rows and the widest Tests & evals row fit 64 columns", () => {
    const { layout, dialect } = adapter;
    const dir = mkdtempSync(join(tmpdir(), "testbud-row-width-"));
    try {
      writeFileSync(join(dir, layout.instructionFile), "# Rules\n");
      // One skill with every leg closed: Tested has a surface, Safety is clean.
      const skillDir = join(
        dir,
        projectHome(layout, "skill") ?? "skills",
        "notes",
      );
      mkdirSync(skillDir, { recursive: true });
      writeFileSync(
        join(skillDir, "SKILL.md"),
        "---\nname: notes\ndescription: Summarise the meeting notes in this folder when asked for a recap.\nallowed-tools: Read\ndisallowed-tools: WebFetch, WebSearch, Bash\n---\n\nRead the notes.\n",
      );
      const scan = byDefaults(
        RULE_SET,
        scanOne(diskView(dir), { layout, dialect }),
      );
      // Tests found only by placement and evals measured, at the widest count of
      // each width: two, three and four-plus digits (where the row turns to percent).
      for (const evaluable of [99, 999, 120_000]) {
        const out = widestCoverageScreen(scan, evaluable);
        const rows = ringRows(out);
        // Guards: a ring left out of the width check by a filter that matches nothing.
        expect(rows.length).toBe(PRINTED_RINGS.length);
        // Guards: the Integrity all-clear, the Safety all-clear or the Tests & evals row wrapping.
        for (const row of rows) expect(row.length, row).toBeLessThanOrEqual(64);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * A hand-written instruction file with no mark declares nothing, so the first
 * screen says its references are not verified (#1244); one inline mark is a
 * declaration and silences it. Real scans, on every harness.
 */
sharedSuite(
  "an unmarked hand-written file is said to be unverified",
  (adapter) => {
    const alertsFor = (text: string): readonly AuditAlert[] => {
      const { layout, dialect } = adapter;
      const dir = mkdtempSync(join(tmpdir(), "testbud-unverified-"));
      try {
        writeFileSync(join(dir, layout.instructionFile), text);
        const scan = byDefaults(
          RULE_SET,
          scanOne(diskView(dir), { layout, dialect }),
        );
        return auditAlertList(scan);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };
    const naming = (alerts: readonly AuditAlert[]): readonly AuditAlert[] =>
      alerts.filter(
        (a) =>
          a.shown === "own-line" &&
          a.line.includes(adapter.layout.instructionFile),
      );
    const prose = "# Rules\n\n- Typecheck: `npm run check`.\n";

    it("names the unmarked file on its own line, and not the marked one", () => {
      // Guards: a hand-written file graded with no word that nothing in it was checked.
      expect(naming(alertsFor(prose))).toHaveLength(1);
      // Guards: a file that declares a reference still told it is unverified.
      expect(
        naming(alertsFor(`${prose}\n<!-- testbud:cmd "npm run check" -->\n`)),
      ).toHaveLength(0);
    });
  },
);
