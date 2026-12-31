/**
 * "Fix first" (`src/audit-fix-first.ts`): no finding leaves the default view
 * silently. Every graded row that charges owns a slot, the slots shown plus
 * the count the footer prints are every slot, each charged row gets a shown
 * slot before any row gets a second, and a row that caps the grade leads (R5).
 * A slot names the file, line and rule of its finding only where the finding
 * carries them: the file the harness read, never one the layout suggests.
 */
import { hasAtLeast } from "remeda";
import { describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pricesOf } from "./core/weight-by-kind.js";
import {
  FIX_FIRST_SHOWN,
  fixFirst,
  fixSlots,
  type FixSlot,
} from "./audit-fix-first.js";
import { auditScore } from "./audit-score.js";
import type { GradedView } from "./core/apply-rules.js";
import { diskView } from "./host/disk-view.io.js";
import type { PriceId } from "./rules/prices.js";
import { type ScanReport } from "./scan.js";
import { GRADED_RINGS, ringDeductions } from "./score-core.js";
import { installedSkillsLine } from "./score-report.js";
import {
  CLEAN_REPORT,
  FINDINGS,
  reportWith,
  scoringSweep,
} from "./score-fixtures.test-support.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { readerOf } from "./third-harness.test-support.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { projectFolder } from "./testing/layout-files.test-support.js";
import { fixtureDir } from "./testing/plugin-dir.test-support.js";
import { scanOne } from "./testing/scan-one.test-support.js";
import { RULES } from "./rules/index.js";
import { graded } from "./testing/graded.test-support.js";

const slotsOf = (raw: ScanReport): readonly FixSlot[] => {
  const r = graded(raw);
  return fixSlots(r, auditScore(r));
};

/** A real scan of `dir`, with the rule set's default severities applied. */
function scanOf(dir: string, adapter: HarnessAdapter): GradedView<ScanReport> {
  return graded(scanOne(diskView(dir), adapter));
}

/** The rule ids a user can configure: each has its own page in docs/rules/. */
const DOCS_RULES = resolve(import.meta.dirname, "..", "docs", "rules");
const documented = (id: string): boolean =>
  existsSync(join(DOCS_RULES, `${id}.md`));

/** The id of the one rule that may charge a price (the test spells no rule id). */
function idOf(price: PriceId): string {
  const owners = RULES.filter((r) => pricesOf<string>(r).includes(price));
  if (!hasAtLeast(owners, 1) || owners.length > 1)
    throw new Error(`no one rule charges ${price}`);
  return owners[0].id;
}

/** The first slot of a row. */
const slotOf = (slots: readonly FixSlot[], row: string): FixSlot | undefined =>
  slots.find((s) => s.kind === "graded" && s.deduction === row);

/** `path:line` of a slot's finding, or what it names instead. */
function placeOf(s: FixSlot | undefined): string {
  if (s?.source.kind !== "finding") return "no finding";
  const { at } = s.source;
  if (at === null) return "no place";
  return at.line === undefined ? at.path : `${at.path}:${String(at.line)}`;
}

/** The rule id a slot names. */
const ruleNamed = (s: FixSlot | undefined): string =>
  s?.source.kind === "finding" ? s.source.rule : "none";

/** The ids of every graded row that charged something. */
const chargedIds = (r: ScanReport): ReadonlySet<string> => {
  const rings = ringDeductions(graded(r));
  return new Set(GRADED_RINGS.flatMap((k) => rings[k].map((d) => d.id)));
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
    // Guards: two slots saying the same thing of one file spend the screen twice.
    const said = slots.map((s) =>
      JSON.stringify([s.problem, s.edit, placeOf(s)]),
    );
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
        const slot = slotOf(fixSlots(r, auditScore(r)), "dead-matcher");
        const line =
          DEAD_HOOKS.split("\n").findIndex((l) => l.includes("Write(")) + 1;
        // Guards: a plugin's hooks file reported as a settings file (or as nothing).
        expect(placeOf(slot)).toBe(`${file}:${String(line)}`);
        // Guards: a row id printed as a rule id, a page that does not exist.
        expect(ruleNamed(slot)).toBe(idOf("dead-matcher"));
        expect(documented(ruleNamed(slot))).toBe(true);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  },
);

const skillFile = (name: string, description: string): string =>
  `---\nname: ${name}\ndescription: ${description}\ndisallowed-tools: Bash, WebFetch, WebSearch\n---\n\n# ${name}\n\nWrite one line.\n`;

sharedSuite("skills graded in their own package are not a fix", (adapter) => {
  it("leaves Fix first empty, and the ring still names the package", () => {
    const dir = mkdtempSync(join(tmpdir(), "testbud-fix-first-"));
    const write = (path: string, text: string): void => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    try {
      const skills = projectFolder(adapter.layout, "skill");
      write("package.json", "{}");
      write(
        `${skills}/greet/SKILL.md`,
        skillFile("greet", "Use when a new teammate asks for a welcome note."),
      );
      write("node_modules/some-pkg/package.json", '{"name":"some-pkg"}');
      write(
        "node_modules/some-pkg/skills/bump/SKILL.md",
        skillFile("bump", "Raises a dependency to its next major version."),
      );
      symlinkSync(
        join(dir, "node_modules/some-pkg/skills/bump"),
        join(dir, skills, "bump"),
        "dir",
      );
      const r = scanOf(dir, adapter);
      const score = auditScore(r);
      const said = installedSkillsLine(r);
      // Guards: the case is real on this harness: an own skill beside a linked one.
      expect(said).toHaveLength(1);
      // Guards: a clean repo told to fix something that needs no fix.
      expect(fixSlots(r, score)).toEqual([]);
      // Guards: the linked skills dropped silently instead of moved to --verbose.
      expect(score.categories.flatMap((c) => c.advisoryFindings ?? [])).toEqual(
        expect.arrayContaining([...said]),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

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
    const slots = fixSlots(r, auditScore(r));
    const matcher = slotOf(slots, "dead-matcher");
    const imported = slotOf(slots, "import");
    const settings = r.hookMatcherFindings[0]?.at.path;
    // Guards: the matcher's slot drops its file and line for a count.
    expect(placeOf(matcher)).toBe(`${settings ?? "?"}:4`);
    expect(ruleNamed(matcher)).toBe(idOf("dead-matcher"));
    // Guards: the import's slot drops its file and line for a count.
    expect(placeOf(imported)).toBe("CLAUDE.md:5");
    expect(ruleNamed(imported)).toBe(idOf("import"));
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

// Charged, and read only by a fresh checkout.
const committedOnly = {
  path: "gone.md",
  token: "@gone.md",
  from: "AGENTS.md",
  fromScope: "repo",
  line: 3,
  resolution: { kind: "missing" },
  seenIn: "committed",
} as const;
// Charged, and read by both.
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

describe("an import some copies of the repository do not read", () => {
  const importSlots = (issues: readonly object[]): readonly FixSlot[] =>
    slotsOf(reportWith([{ instructionImportIssues: issues }])).filter(
      (s) => s.kind === "graded" && s.deduction === "import",
    );

  it("is a fix with its place when only a fresh checkout reads it", () => {
    // Guards: a charged import that appears nowhere, or with no file to open.
    expect(importSlots([committedOnly]).map(placeOf)).toEqual(["AGENTS.md:3"]);
  });

  it("is no fix when only this machine reads it: it costs nothing", () => {
    // Guards: a slot naming an import the grade did not charge.
    expect(importSlots([committedOnly, shown, local]).map(placeOf)).toEqual([
      "AGENTS.md:3",
      "CLAUDE.md:3",
    ]);
  });
});

describe("the order Fix first shows", () => {
  it("gives each charged row a shown slot before any row gets a second", () => {
    const r = reportWith([
      FINDINGS["fence"](13),
      FINDINGS["dead-tool"](2),
      FINDINGS["disallowed-typo"](1),
    ]);
    const rows = rowsOf(fixFirst(slotsOf(r)).shown);
    // Guards: one row with many findings filling the screen and hiding the others (R5).
    expect(new Set(rows).size).toBe(rows.length);
    expect(new Set(rows)).toEqual(chargedIds(r));
  });

  it("puts a row that caps the grade first", () => {
    const r = reportWith([FINDINGS["fence"](13), FINDINGS["dead-tool"](1)]);
    // Guards: the finding that holds the grade at its cap must lead (R5 order).
    expect(rowsOf(fixFirst(slotsOf(r)).shown)[0]).toBe("dead-tool");
  });

  it("is empty for a clean report", () => {
    // Guards: a clean report inventing a fix.
    expect(slotsOf(reportWith([], CLEAN_REPORT))).toEqual([]);
  });
});
