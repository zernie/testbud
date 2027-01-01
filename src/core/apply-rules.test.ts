/**
 * `applyRules` — the one place a scan meets the resolved config. Fixture rules,
 * groups and prices, not shipped ones: what is under test is the machinery, and
 * a test of generic code that names a real rule is a test of that rule.
 */
import { describe, expect, it, vi } from "vitest";

import { CLEAN_SKILL, ruleInput } from "../testing/rule-input.test-support.js";
import {
  applyRules,
  findingsOf,
  gradedView,
  type Scored,
} from "./apply-rules.js";
import type { Price } from "./price.js";
import {
  defineRule,
  type RuleGroups,
  type RuleSet,
  type RuleSpec,
  type ScanInput,
} from "./rule.js";
import { ADVICE, pricesOf, UNSURE } from "./weight-by-kind.js";

const price = (points: number): Price => ({
  ring: "Structure",
  points,
  caps: false,
  repeats: "each",
  label: "thing(s)",
  row: { one: "thing", many: "things" },
  resolves: null,
  evidence: { known: "fact", because: "a fixture" },
});
const PRICES = { cheap: price(5), dear: price(10) };
const GROUPS: RuleGroups = {
  graded: { graded: true, label: "Graded" },
  shown: { graded: false, label: "Shown — not graded", blurb: "Never scored." },
};
const setOf = (...rules: readonly RuleSpec[]): RuleSet => ({
  rules,
  groups: GROUPS,
  prices: PRICES,
});

/** Where every finding of the graded rules is. */
const pathsOf = ({ findings }: Pick<Scored, "findings">): readonly string[] =>
  findings.flatMap((r) => r.findings).map((f) => f.path);

const fixture = {
  bucket: "external-decidable",
  surface: ["skill"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "a fixture",
  detector: "fixture",
} as const;

const found = (s: ScanInput["skills"][number]) => ({
  kind: "finding" as const,
  harnesses: s.harnesses,
  path: s.path,
  line: 3,
  subject: s.name,
  message: "found",
});
const listed = defineRule({
  ...fixture,
  id: "fixture-listed",
  group: "graded",
  weights: "free",
  legacy: { scanField: "items" },
});
const rowOnly = defineRule({
  ...fixture,
  id: "fixture-row",
  group: "graded",
  weights: "free",
});
const ungraded = defineRule({
  ...fixture,
  id: "fixture-ungraded",
  group: "shown",
  weights: "free",
  runs: "per-plugin",
  findings: (scan: ScanInput) => scan.skills.map(found),
});
const priced = defineRule({
  ...fixture,
  id: "fixture-priced",
  group: "graded",
  weights: { broken: { price: "cheap" }, fine: ADVICE },
  runs: "per-plugin",
  findings: (scan: ScanInput) =>
    scan.skills.map((s) => ({ ...found(s), weighedAs: "broken" as const })),
  shown: (scan: ScanInput, firesAt: (path: string) => boolean) => ({
    skills: scan.skills.filter((s) => firesAt(s.path)),
  }),
});
const SET = setOf(listed, rowOnly, ungraded, priced);

const ALPHA = { ...CLEAN_SKILL, name: "alpha", path: "skills/alpha/SKILL.md" };
const BETA = { ...CLEAN_SKILL, name: "beta", path: "legacy/beta/SKILL.md" };
const SCAN = {
  ...ruleInput({ skills: [ALPHA] }),
  items: ["a", "b"],
  counted: ["x"],
};
const TWO = { ...SCAN, skills: [ALPHA, BETA] };
const switchOf = (...on: readonly RuleSpec[]) => {
  const ids = on.map((r) => r.id);
  return {
    mayFire: (id: string) => ids.includes(id),
    firesAt: (id: string) => ids.includes(id),
  };
};
/** Every rule on, and off for `legacy/`. */
const NOT_IN_LEGACY = {
  mayFire: () => true,
  firesAt: (_rule: string, path: string) => !path.startsWith("legacy/"),
};

describe("applyRules — an off rule's scan field", () => {
  it("is emptied when the rule cannot fire", () => {
    expect(applyRules(SET, switchOf(), SCAN).items).toEqual([]);
  });

  it("is kept when the rule can fire anywhere", () => {
    expect(applyRules(SET, switchOf(listed), SCAN).items).toEqual(["a", "b"]);
  });

  it("a field no rule declares stays as scanned", () => {
    expect(applyRules(SET, switchOf(), SCAN).counted).toEqual(["x"]);
  });

  it("a declared field that is not a list is left alone", () => {
    const odd = { ...SCAN, items: "not a list" };
    expect(applyRules(SET, switchOf(), odd).items).toBe("not a list");
  });

  it("the scan it was handed is not mutated", () => {
    applyRules(SET, switchOf(), SCAN);
    expect(SCAN.items).toEqual(["a", "b"]);
  });
});

describe("applyRules — ungraded groups", () => {
  it("an ungraded group's rule that is on reports in its group's block, under the group's label", () => {
    const out = applyRules(SET, switchOf(ungraded), SCAN);
    expect(out.ungraded).toEqual([
      {
        group: "shown",
        label: "Shown — not graded",
        blurb: "Never scored.",
        rules: [{ rule: ungraded.id, findings: [found(ALPHA)] }],
      },
    ]);
    // Guards: an ungraded finding reaching what a scorer reads.
    expect(out.findings).toEqual([]);
    expect("ungraded" in gradedView(out)).toBe(false);
  });

  it("a rule that is on and found nothing is still listed, so the reader sees it ran", () => {
    const out = applyRules(SET, switchOf(ungraded), ruleInput());
    expect(out.ungraded).toEqual([
      expect.objectContaining({
        rules: [{ rule: ungraded.id, findings: [] }],
      }),
    ]);
  });

  it("no block at all when no rule of an ungraded group is on", () => {
    expect(applyRules(SET, switchOf(rowOnly), SCAN).ungraded).toEqual([]);
  });
});

describe("applyRules — a priced rule", () => {
  it("on: the scorer gets its findings and the price they carry", () => {
    const out = applyRules(SET, switchOf(priced), SCAN);
    expect(out.findings).toEqual([
      {
        rule: priced.id,
        findings: [{ ...found(ALPHA), price: "cheap" }],
      },
    ]);
    // Guards: a price no rule of the run may charge reported as checked.
    expect(Object.keys(out.prices)).toEqual(["cheap"]);
    expect(out.notCounted).toEqual([]);
  });

  it("off: the scorer gets nothing, and the report is told what it leaves out", () => {
    const out = applyRules(SET, switchOf(), TWO);
    expect(out.findings).toEqual([]);
    expect(out.prices).toEqual({});
    expect(out.skills).toEqual([]);
    // Guards: a priced rule switched off reading as a silent A.
    expect(out.notCounted).toEqual([
      { rule: priced.id, how: "off", findings: 2 },
    ]);
  });

  it("off with nothing to find is still named, for the points it could not take", () => {
    expect(applyRules(SET, switchOf(), ruleInput()).notCounted).toEqual([
      { rule: priced.id, how: "off", findings: 0 },
    ]);
  });

  it("off at one path (an override): that path's finding is out, and counted as left out", () => {
    const out = applyRules(setOf(priced), NOT_IN_LEGACY, TWO);
    expect(pathsOf(out)).toEqual([ALPHA.path]);
    // Guards: a report that shows what the override silenced.
    expect(out.skills.map((s) => s.name)).toEqual(["alpha"]);
    expect(out.notCounted).toEqual([
      { rule: priced.id, how: "overridden", findings: 1 },
    ]);
  });

  it("a free rule that is off is never named", () => {
    const out = applyRules(setOf(rowOnly, ungraded), switchOf(), SCAN);
    expect(out.notCounted).toEqual([]);
  });
});

describe("applyRules — the prices of a run", () => {
  it("keep the table's order, whatever order the rules are in", () => {
    const dear = defineRule({
      ...fixture,
      id: "fixture-dear",
      group: "graded",
      weights: { broken: { price: "dear" } },
    });
    const out = applyRules(setOf(dear, priced), switchOf(dear, priced), SCAN);
    // Guards: the order of rows of equal cost following the rule list.
    expect(Object.keys(out.prices)).toEqual(Object.keys(PRICES));
  });
});

describe("findingsOf — the one place a finding is weighed", () => {
  const weights = { broken: { price: "cheap" }, guess: UNSURE, fine: ADVICE };
  const reporting = (weighedAs: string) => ({
    id: "fixture-weighed",
    weights,
    runs: "per-plugin",
    findings: (scan: ScanInput) =>
      scan.skills.map((s) => ({ ...found(s), weighedAs })),
  });

  it.each(["broken", "guess", "fine"] as const)(
    "puts on a %s finding what the table says, and drops the kind",
    (kind) => {
      expect(findingsOf(reporting(kind), SCAN)).toEqual([
        { ...found(ALPHA), ...weights[kind] },
      ]);
    },
  );

  // Guards: a kind nobody weighed read as one that costs nothing.
  it("ends the run on a kind the table does not hold", () => {
    expect(() => findingsOf(reporting("new"), SCAN)).toThrow(/fixture-weighed/);
  });

  it("a rule's prices are those of its table, each once", () => {
    const twice = { ...weights, too: weights.broken };
    expect(pricesOf({ weights: twice })).toEqual(["cheap"]);
    expect(pricesOf({ weights: "free" })).toEqual([]);
  });
});

describe("applyRules — a lazy detector", () => {
  const reader = defineRule({
    ...fixture,
    id: "fixture-lazy",
    group: "shown",
    weights: "free",
    runs: "per-plugin",
    findings: (scan: ScanInput) =>
      scan.deadReferences().map((d) => ({
        kind: "finding" as const,
        path: d.from,
        harnesses: d.harnesses,
        subject: d.token,
        message: "dead",
      })),
  });

  it("an off free rule never runs the detector; an on rule runs it once", () => {
    const detector = vi.fn(() => []);
    const scan = { ...SCAN, deadReferences: detector };
    applyRules(setOf(reader), switchOf(), scan);
    // Guards: with the rule off the detector is never invoked (no parse, no walk).
    expect(detector).toHaveBeenCalledTimes(0);
    applyRules(setOf(reader), switchOf(reader), scan);
    expect(detector).toHaveBeenCalledTimes(1);
  });
});
