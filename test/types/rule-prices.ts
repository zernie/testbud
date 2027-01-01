/**
 * Type-level constraint: a point can be lost only through a kind of finding its
 * rule weighed (testbud#1658). A rule says what each kind weighs or that it is
 * free, a finding names its kind and never a price, a price exists in the table,
 * a priced kind is one to prove, a group that is never graded holds only free
 * rules, and a scorer takes no raw scan.
 *
 * Compiled with `tsc --noEmit` (npm run test:types); never executed.
 * `// @ts-expect-error` marks must-NOT-compile cases.
 */
import { auditScore } from "../../dist/audit-score.js";
import type { FilteredScan, GradedView } from "../../dist/core/apply-rules.js";
import { defineRule, type RuleSpec } from "../../dist/core/rule.js";
import { UNSURE } from "../../dist/core/weight-by-kind.js";
import type {
  ChargedKind,
  WeightByKind,
} from "../../dist/core/weight-by-kind.js";
import type { ShippedRule } from "../../dist/rules/index.js";
import type { ScanReport } from "../../dist/scan-report.js";
import { headline } from "../../dist/score-core.js";

const policy = {
  id: "fixture",
  group: "structural",
  bucket: "structural-closed",
  surface: ["skill"],
  defaultSeverity: "warn",
  cure: "edit",
  summary: "a fixture",
  detector: "fixture",
} as const;
const base = { ...policy, runs: "per-plugin" } as const;
const silent = { ...base, findings: () => [] } as const;

const at = {
  kind: "finding",
  path: "a.md",
  subject: "a",
  message: "found",
  harnesses: ["one"],
} as const;

/** The planted cases below differ from this one in the one thing they get wrong. */
export const good = defineRule({
  ...base,
  weights: { broken: { price: "fence" }, guess: UNSURE },
  findings: () => [{ ...at, weighedAs: "broken" as const }],
}) satisfies ShippedRule;

export const unweighed = defineRule({
  ...base,
  weights: { broken: { price: "fence" } },
  // @ts-expect-error -- a kind the rule's table does not weigh.
  findings: () => [{ ...at, weighedAs: "new" as const }],
});

export const kindless = defineRule({
  ...base,
  weights: { broken: { price: "fence" } },
  // @ts-expect-error -- a finding of a rule with a table names its kind.
  findings: () => [at],
});

export const chargesByHand = defineRule({
  ...base,
  weights: { broken: { price: "fence" } },
  findings: () => [
    // @ts-expect-error -- the table alone prices a finding.
    { ...at, weighedAs: "broken" as const, price: "fence" as const },
  ],
});

export const advisesByHand = defineRule({
  ...base,
  weights: "free",
  // @ts-expect-error -- nor does a rule soften one by hand.
  findings: () => [{ ...at, advisory: true as const }],
});

export const chargesForFree = defineRule({
  ...base,
  weights: "free",
  // @ts-expect-error -- a free rule's finding carries no price.
  findings: () => [{ ...at, price: "fence" as const }],
});

/** The kinds that need a proof are the priced ones, however the table is typed. */
export const proofs = {
  broken: "proven",
} satisfies Record<ChargedKind<(typeof good)["weights"]>, string>;

type Wide = WeightByKind<"broken" | "guess", "fence">;
// @ts-expect-error -- a table that hides which kinds are free owes a proof for each.
export const wide: Record<ChargedKind<Wide>, string> = { broken: "proven" };

export const unknownPrice = defineRule({
  ...silent,
  weights: { broken: { price: "no-such-price" } },
  // @ts-expect-error -- the table has no such price.
}) satisfies ShippedRule;

// @ts-expect-error -- a rule says what it costs, or that it is free.
export const unsaid: RuleSpec = { ...silent };

export const pricedInUngraded = defineRule({
  ...silent,
  group: "experimental",
  weights: { broken: { price: "fence" } },
  // @ts-expect-error -- a group that is never graded holds only free rules.
}) satisfies ShippedRule;

export const freeInUngraded = defineRule({
  ...silent,
  group: "experimental",
  weights: "free",
}) satisfies ShippedRule;

export const scoresRaw = (
  raw: ScanReport,
  shown: FilteredScan<ScanReport>,
  graded: GradedView<ScanReport>,
): readonly unknown[] => [
  auditScore(graded),
  headline(graded),
  // @ts-expect-error -- a scan is no result of any rule.
  auditScore(raw),
  // @ts-expect-error -- a scan is no result of any rule.
  headline(raw),
  // @ts-expect-error -- the ungraded findings must be dropped first.
  auditScore(shown),
];

/** When a rule runs decides what it may read. */
const readsItsOwn = defineRule({
  ...policy,
  runs: "once",
  weights: "free",
  findings: (repo) => repo.specs().map(({ path }) => ({ ...at, path })),
});
export const reads: ShippedRule = readsItsOwn;

export const readsTooMuch = defineRule({
  ...policy,
  runs: "per-plugin",
  weights: "free",
  // @ts-expect-error -- one plugin's scan does not hold the repository.
  findings: (scan) => scan.specs(),
});

// @ts-expect-error -- a rule that did not go through `defineRule` is not shipped.
export const undeclared: ShippedRule = { ...silent, weights: "free" };
