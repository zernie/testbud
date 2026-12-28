/**
 * "Fix first" (`src/audit-fix-first.ts`): no finding leaves the default view
 * silently. Every graded row that charges owns a slot, the slots shown plus
 * the count the footer prints are every slot, each charged row gets a shown
 * slot before any row gets a second, and a row that caps the grade leads (R5).
 * A slot names the file, line and rule of its finding only where the finding
 * carries them: the file the harness read, never one the layout suggests.
 */
import { describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  FIX_FIRST_SHOWN,
  fixFirst,
  fixSlots,
  type FixSlot,
} from "./audit-fix-first.js";
import { ruleOf, type FixScan } from "./audit-fix-source.js";
import { auditScore } from "./audit-score.js";
import { applyRules, gradedView } from "./core/apply-rules.js";
import { defaultSeverities } from "./core/rule.js";
import { diskView } from "./host/disk-view.io.js";
import { ruleResolver } from "./overrides.js";
import { RULES, RULE_GROUPS } from "./rules/index.js";
import { type ScanReport } from "./scan.js";
import { GRADED_RINGS, ringDeductions } from "./score-core.js";
import {
  CLEAN_REPORT,
  FINDINGS,
  reportWith,
  scoringSweep,
} from "./score-fixtures.test-support.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { readerOf } from "./third-harness.test-support.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { fixtureDir } from "./testing/plugin-dir.test-support.js";
import { scanOne } from "./testing/scan-one.test-support.js";

const slotsOf = (r: ScanReport): readonly FixSlot[] =>
  fixSlots({ ...r, findings: [] }, auditScore(r), RULES);

/** A real scan of `dir`, with the rule set's default severities applied. */
function scanOf(dir: string, adapter: HarnessAdapter): FixScan {
  return gradedView(
    applyRules(
      RULES,
      RULE_GROUPS,
      ruleResolver(defaultSeverities(RULES)),
      scanOne(diskView(dir), adapter),
    ),
  );
}

/** The rule ids a user can configure: each has its own page in docs/rules/. */
const DOCS_RULES = resolve(import.meta.dirname, "..", "docs", "rules");
const documented = (id: string): boolean =>
  existsSync(join(DOCS_RULES, `${id}.md`));

/** The id of the one rule a detector belongs to (the test spells no rule id). */
function idOf(detector: string): string {
  const owner = ruleOf(RULES, detector);
  if (owner.kind !== "rule") throw new Error(`no one rule owns ${detector}`);
  return owner.id;
}

/** The first slot of a row. */
const slotOf = (slots: readonly FixSlot[], row: string): FixSlot | undefined =>
  slots.find((s) => s.kind === "graded" && s.deduction === row);

/** `path:line` of a slot's finding, or what it names instead. */
function placeOf(s: FixSlot | undefined): string {
  if (s?.source.kind !== "finding") return "no finding";
  const { at } = s.source;
  if (at === null) return "no place";
  return at.line.kind === "line"
    ? `${at.path}:${String(at.line.line)}`
    : at.path;
}

/** The rule id a slot names, or the reason it names none. */
function ruleNamed(s: FixSlot | undefined): string {
  return s?.source.kind === "finding" && s.source.rule.kind === "rule"
    ? s.source.rule.id
    : "none";
}

/** The ids of every graded row that charged something. */
const chargedIds = (r: ScanReport): ReadonlySet<string> => {
  const rings = ringDeductions(r);
  return new Set(
    GRADED_RINGS.flatMap((k) =>
      rings[k].filter((d) => d.n > 0).map((d) => d.id),
    ),
  );
};

/** The rows a list of slots names, in order. */
const rowsOf = (slots: readonly FixSlot[]): readonly string[] =>
  slots.flatMap((s) => (s.kind === "graded" ? [s.deduction] : []));

describe("Fix first never drops a finding", () => {
  it.each(scoringSweep())("$name", ({ report }) => {
    const slots = slotsOf(report);
    const { shown, more } = fixFirst(slots);
    // Guards: a slot neither shown nor counted vanishes from the default view (R5).
    expect(shown.length + more).toBe(slots.length);
    expect(shown.length).toBeLessThanOrEqual(FIX_FIRST_SHOWN);
    // Guards: a row charged in the grade but never named as a fix.
    expect(new Set(rowsOf(slots))).toEqual(chargedIds(report));
    // Guards: two slots saying the same thing spend the screen twice.
    const said = slots.map((s) => JSON.stringify([s.problem, s.edit]));
    expect(new Set(said).size).toBe(said.length);
    // Guards: a slot naming a rule with no page to open (a row id, a guess).
    const named = slots.map(ruleNamed).filter((id) => id !== "none");
    expect(named.filter((id) => !documented(id))).toEqual([]);
  });
});

/** A hooks file whose one registration has a matcher that does not compile. */
const DEAD_HOOKS = JSON.stringify(
  {
    hooks: {
      PreToolUse: [
        {
          matcher: "Write(",
          hooks: [{ type: "command", command: "echo hi" }],
        },
      ],
    },
  },
  null,
  2,
);

sharedSuite(
  "a dead matcher names the file the harness read it from",
  (adapter) => {
    it("names that file and the matcher's line, and the rule", () => {
      const entry = adapter.layout.hookFiles?.[0];
      // Guards: the case is a real one on this harness, not a silent skip.
      expect(entry?.kind).toBe("file");
      const file = entry?.kind === "file" ? entry.path : "";
      const dir = mkdtempSync(join(tmpdir(), "testbud-fix-first-"));
      try {
        fixtureDir(dir, adapter.layout);
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(join(dir, file), DEAD_HOOKS);
        const r = scanOf(dir, adapter);
        const slot = slotOf(fixSlots(r, auditScore(r), RULES), "dead-matcher");
        const line =
          DEAD_HOOKS.split("\n").findIndex((l) => l.includes("Write(")) + 1;
        // Guards: a plugin's hooks file reported as a settings file (or as nothing).
        expect(placeOf(slot)).toBe(`${file}:${String(line)}`);
        // Guards: a row id printed as a rule id, a page that does not exist.
        expect(ruleNamed(slot)).toBe(idOf("hookMatcherIssues"));
        expect(documented(ruleNamed(slot))).toBe(true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  },
);

describe("where a slot says its finding is", () => {
  it("names the file and line of each finding in the mixed fixture", () => {
    const fixture = resolve(
      import.meta.dirname,
      "..",
      "test",
      "fixtures",
      "lint-mixed-findings",
    );
    const r = scanOf(fixture, readerOf("CLAUDE.md"));
    const slots = fixSlots(r, auditScore(r), RULES);
    const matcher = slotOf(slots, "dead-matcher");
    const imported = slotOf(slots, "import");
    const settings = r.hookMatcherFindings[0]?.at.path;
    // Guards: the matcher's slot drops its file and line for a count.
    expect(placeOf(matcher)).toBe(`${settings ?? "?"}:4`);
    expect(ruleNamed(matcher)).toBe(idOf("hookMatcherIssues"));
    // Guards: the import's slot drops its file and line for a count.
    expect(placeOf(imported)).toBe("CLAUDE.md:5");
    expect(ruleNamed(imported)).toBe(idOf("unresolvedImports"));
    // Guards: the fixture's two located findings are both shown first.
    expect(fixFirst(slots).shown).toEqual(
      expect.arrayContaining([matcher, imported]),
    );
  });

  it("keeps two files apart when a matcher says the same thing in both", () => {
    const one = reportWith([
      FINDINGS["dead-matcher"](1),
    ]).hookMatcherFindings.at(0);
    if (one === undefined) throw new Error("the builder made no finding");
    const r = {
      ...reportWith([]),
      hookMatcherFindings: [one, { ...one, at: { ...one.at, path: "b.json" } }],
    };
    const places = slotsOf(r)
      .filter((s) => s.kind === "graded" && s.deduction === "dead-matcher")
      .map(placeOf);
    // Guards: dedupe merging the same words in two files into one slot.
    expect(places).toEqual(["hooks.json:1", "b.json:1"]);
  });
});

// Charged and never reported: read only from the committed tree.
const committedOnly = {
  path: "gone.md",
  token: "@gone.md",
  from: "AGENTS.md",
  fromScope: "repo",
  line: 3,
  resolution: { kind: "missing" },
  seenIn: "committed",
} as const;
// Charged and reported.
const shown = {
  ...committedOnly,
  path: "seen.md",
  token: "@seen.md",
  from: "CLAUDE.md",
  seenIn: "both",
} as const;
// Reported and never charged: written in one machine's file.
const local = {
  ...shown,
  path: "mine.md",
  token: "@mine.md",
  from: "CLAUDE.local.md",
  fromScope: "local",
  seenIn: "effective",
} as const;

describe("a charged import the rule module does not report", () => {
  it("still owns a slot, read from the row's label, naming no place", () => {
    const r = reportWith([{ instructionImportIssues: [committedOnly] }]);
    const slot = slotOf(slotsOf(r), "import");
    // Guards: a charged row that appears nowhere in Fix first (R5).
    expect(slot).toBeDefined();
    // Guards: a slot naming a place the shown findings do not hold.
    expect(slot?.source).toEqual({ kind: "words" });
  });

  it("names only the imports both charged and reported", () => {
    const r = reportWith([
      { instructionImportIssues: [committedOnly, shown, local] },
    ]);
    const findings = [
      {
        rule: idOf("unresolvedImports"),
        findings: [shown, local].map((i) => ({
          kind: "finding" as const,
          harnesses: ["h"] as const,
          path: i.from,
          line: i.line,
          subject: i.token,
          message: `imports ${i.path}`,
        })),
      },
    ];
    const slots = fixSlots({ ...r, findings }, auditScore(r), RULES).filter(
      (s) => s.kind === "graded" && s.deduction === "import",
    );
    // Guards: a slot naming an import the grade did not charge, or one no finding was printed for.
    expect(slots.map(placeOf)).toEqual(["CLAUDE.md:3"]);
  });
});

describe("the order Fix first shows", () => {
  it("gives each charged row a shown slot before any row gets a second", () => {
    const r = reportWith([
      FINDINGS["trifecta-unit"](13),
      FINDINGS["dead-tool"](2),
      FINDINGS.overlap(1),
    ]);
    const rows = rowsOf(fixFirst(slotsOf(r)).shown);
    // Guards: one row with many findings filling the screen and hiding the others (R5).
    expect(new Set(rows).size).toBe(rows.length);
    expect(new Set(rows)).toEqual(chargedIds(r));
  });

  it("puts a row that caps the grade first", () => {
    const r = reportWith([
      FINDINGS["trifecta-unit"](13),
      FINDINGS["dead-tool"](1),
    ]);
    // Guards: the finding that holds the grade at its cap must lead (R5 order).
    expect(rowsOf(fixFirst(slotsOf(r)).shown)[0]).toBe("dead-tool");
  });

  it("is empty for a clean report", () => {
    // Guards: a clean report inventing a fix.
    expect(slotsOf(reportWith([], CLEAN_REPORT))).toEqual([]);
  });
});
