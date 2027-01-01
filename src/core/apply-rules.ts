/**
 * ONE ANSWER TO "IS THIS RULE ON?" FOR EVERYTHING A REPORT SHOWS.
 *
 * `lint` asked the resolver per rule; `audit` did not ask at all, so a rule the
 * repo turned off still printed in the audit (`hand-written-hook`, off by
 * default, listed every hook line testbud did not write). `applyRules` is the
 * one place a scan meets the resolved config: it blanks what an OFF rule found
 * and mints the {@link FilteredScan} brand that every renderer takes — so a
 * renderer handed a raw scan is a tsc error, not an off rule on screen.
 *
 * Generic machinery: it takes the rule set, the groups and the resolver as
 * parameters (`src/rules/` and `../overrides.ts` stay outside core) and names no
 * rule and no group. Which scan field a not-yet-migrated rule's findings sit in
 * is that rule's own declaration (`RuleSpec.legacy.scanField`); a migrated
 * rule's findings come from its own `findings`.
 *
 * UNGRADED GROUPS. A rule in a group with `graded: false` is shown and never
 * scored: its findings go to `ungraded`, one block per group, headed by the
 * group's own `label`/`blurb`. A scorer takes a {@link GradedView}, which has no
 * `ungraded` — so handing one the filtered scan is a tsc error, not a coin
 * flip moving the grade.
 *
 * THE GRADE READS RESULTS, NOT THE SCAN. A rule's finding names its kind, and
 * {@link findingsOf} puts on it what the rule's table says that kind weighs, so
 * no rule prices a finding by hand. {@link Scored} is all a scorer takes: the
 * findings and the prices. So a number the scan carries cannot reach the grade
 * without a rule that reports it with a file, and an off rule, or one an
 * override turns off for a folder, costs nothing. `resolver` is asked at each finding's own path, the same
 * per-path answer `lint` asks. What an off PRICED rule leaves out is named in
 * `notCounted`, so switching a rule off never reads as a silent A.
 *
 * SCOPE: a rule that is not a module yet has no findings here. If it is only
 * shown, it names the scan field to blank (`RuleSpec.legacy.scanField`).
 */
import { pickBy } from "remeda";

import type { PriceTable } from "./price.js";
import { failureText } from "./failure-text.js";
import { mapNonEmpty, type NonEmpty } from "./harness-evidence.js";
import type {
  AnyFinding,
  Finding,
  RuleSet,
  RuleSpec,
  RuleThatRuns,
  ScanInput,
} from "./rule.js";
import { pricesOf, type Weight } from "./weight-by-kind.js";

/** The part of a rule resolver this needs: whether a rule can fire anywhere. */
export interface RuleSwitch {
  mayFire(rule: string): boolean;
  /**
   * Whether `rule` fires for a finding at `path`, relative to the scanned
   * directory — `overrides` can turn a rule off for one folder.
   */
  firesAt(rule: string, path: string): boolean;
}

/** The brand's key — module-private, so only this file can mint the brand. */
const FILTERED: unique symbol = Symbol("filtered-scan");

/** One rule that is on, and everything it found (possibly nothing). */
export interface RuleResult {
  readonly rule: string;
  /** The rule's own `advisory`: shown with `⚠`, never a structural issue. */
  readonly advisory?: true;
  readonly findings: readonly AnyFinding[];
}

/** What a scorer reads: every graded rule's findings, and what each price means. */
export interface Scored {
  readonly findings: readonly RuleResult[];
  /** Only the prices some rule that is on may charge. */
  readonly prices: PriceTable;
}

/** A rule whose findings would cost points, and the config leaves some out. */
export interface NotCounted {
  readonly rule: string;
  /** Off everywhere, or by an `overrides` entry for the findings' paths. */
  readonly how: "off" | "overridden";
  /** How many findings that would cost points are left out. */
  readonly findings: number;
}

/** An ungraded group's block: its label and the rules of it that are on. */
export interface UngradedGroup {
  readonly group: string;
  readonly label: string;
  readonly blurb?: string;
  readonly rules: readonly RuleResult[];
}

/**
 * A scan with the resolved config applied. Minted ONLY by {@link applyRules}
 * (`local/frame-mint` refuses an `as FilteredScan` anywhere else).
 */
export type FilteredScan<S extends object> = S & {
  readonly [FILTERED]: true;
  /** Only a renderer reads this (`no-restricted-syntax` in the scorers). */
  readonly ungraded: readonly UngradedGroup[];
  /** The priced rules this config leaves out, all or in part. */
  readonly notCounted: readonly NotCounted[];
} & Scored;

/** A scan with its {@link Scored} part, and no ungraded findings. */
export type GradedView<S extends object> = S &
  Scored &
  Pick<FilteredScan<S>, "notCounted"> & { readonly ungraded?: never };

/** The rules whose findings the config keeps out of the grade. */
export const uncountedIn = ({
  notCounted,
}: Pick<FilteredScan<object>, "notCounted">): readonly NotCounted[] =>
  notCounted.filter(({ findings }) => findings > 0);

/** A rule that threw, by name. Its silence would read as a clean repository. */
export class RuleFailedError extends Error {
  override readonly name = "RuleFailedError";
  constructor(rule: string, cause: unknown) {
    super(`rule \`${rule}\` could not run: ${failureText(cause)}`, { cause });
  }
}

/** What a kind weighs in the rule's table; one it does not hold ends the run. */
function weightOf(
  weights: RuleSpec["weights"],
  kind: string | undefined,
): Weight<string> {
  if (weights === "free") return {};
  const weight = kind === undefined ? undefined : weights[kind];
  if (weight === undefined)
    throw new Error(`its table does not weigh the kind ${String(kind)}`);
  return weight;
}

/**
 * The one place a finding gets its price, its `⚠`, its ceiling and, where the
 * rule named none, its harnesses.
 */
export const weighed =
  (weights: RuleSpec["weights"], loading: (path: string) => NonEmpty<string>) =>
  ({ weighedAs, harnesses, ...said }: Finding<string>): AnyFinding => ({
    ...said,
    ...weightOf(weights, weighedAs),
    harnesses: harnesses ?? loading(said.path),
  });

/** The harnesses a scan was read as. */
export const harnessesOf = ({
  harnesses,
}: Pick<ScanInput, "harnesses">): NonEmpty<string> =>
  mapNonEmpty(harnesses, (h) => h.name);

/** What a rule asked per plugin needs, to be asked. */
type AskedPerPlugin = Pick<
  RuleThatRuns<"per-plugin">,
  "id" | "findings" | "weights" | "options"
>;

/** What `rule` finds in `scan`; a rule that throws ends the run, by its name. */
export function findingsOf(
  rule: AskedPerPlugin,
  scan: ScanInput,
): readonly AnyFinding[] {
  const weigh = weighed(rule.weights, () => harnessesOf(scan));
  try {
    return rule
      .findings(scan, rule.options?.parse({}))
      .flatMap((f) =>
        f.kind === "finding" || f.kind === "note" ? [weigh(f)] : [],
      );
  } catch (cause) {
    throw new RuleFailedError(rule.id, cause);
  }
}

/** The rules `audit` asks: those of a plugin, but the ones that opt out. */
const isAudited = (rule: RuleSpec): rule is RuleThatRuns<"per-plugin"> =>
  rule.runs === "per-plugin" && rule.inAudit !== false;

/** `scan` with `field` emptied, when that field is a list. */
function blank<S extends object>(scan: S, field: string): S {
  return Array.isArray(Reflect.get(scan, field))
    ? { ...scan, [field]: [] }
    : scan;
}

/** The ungraded groups' blocks: each group that has a rule on, in order. */
function ungradedOf(
  { rules, groups }: RuleSet,
  resultOf: (rule: RuleSpec) => RuleResult,
): readonly UngradedGroup[] {
  return Object.entries(groups)
    .filter(([, g]) => !g.graded)
    .map(([group, g]) => ({
      group,
      label: g.label,
      ...(g.blurb === undefined ? {} : { blurb: g.blurb }),
      rules: rules.filter((r) => r.group === group).map(resultOf),
    }))
    .filter((g) => g.rules.length > 0);
}

/** `rule`'s findings, of those `resolver` lets fire. */
function resultOf(rule: RuleSpec, findings: readonly AnyFinding[]): RuleResult {
  return {
    rule: rule.id,
    ...(rule.advisory === undefined ? {} : { advisory: rule.advisory }),
    findings,
  };
}

const isPriced = (rule: RuleSpec): boolean => pricesOf(rule).length > 0;

/** What a rule's findings would have cost, had the config not left them out. */
function leftOutOf(
  rule: RuleSpec,
  o: { readonly on: boolean; readonly silenced: readonly AnyFinding[] },
): readonly NotCounted[] {
  const findings = o.silenced.filter((f) => f.price !== undefined).length;
  if (!isPriced(rule) || (o.on && findings === 0)) return [];
  return [{ rule: rule.id, how: o.on ? "overridden" : "off", findings }];
}

/**
 * Apply the resolved config to a scan: every rule reports, what the config
 * turns off (everywhere, or at a finding's path) is taken out, an off
 * unmigrated rule has the scan field it declares emptied, and the ungraded
 * groups' rules that are on report into `ungraded`. Pure; the scan is not
 * mutated.
 */
export function applyRules<S extends ScanInput>(
  set: RuleSet,
  resolver: RuleSwitch,
  scan: S,
): FilteredScan<S> {
  const isOn = (r: RuleSpec): boolean => resolver.mayFire(r.id);
  const firesAt = (r: RuleSpec, path: string): boolean =>
    isOn(r) && resolver.firesAt(r.id, path);
  const graded = (r: RuleSpec): boolean => set.groups[r.group]?.graded ?? false;
  // An off rule is asked only when it is priced: a free one may be costly to run.
  const asked = set.rules
    .filter((r) => isOn(r) || isPriced(r))
    .map((rule) => {
      const all = isAudited(rule) ? findingsOf(rule, scan) : [];
      const fires = (f: AnyFinding): boolean => firesAt(rule, f.path);
      return {
        rule,
        found: all.filter(fires),
        silenced: all.filter((f) => !fires(f)),
      };
    });
  const on = asked.filter(({ rule }) => isOn(rule));
  const shown = (rule: RuleSpec): RuleResult =>
    resultOf(rule, on.find((o) => o.rule === rule)?.found ?? []);
  return {
    ...set.rules.reduce(
      (acc, r) =>
        r.runs !== "per-plugin" || r.shown === undefined
          ? acc
          : { ...acc, ...r.shown(acc, (path) => firesAt(r, path)) },
      blankOff(set.rules, isOn, scan),
    ),
    // A filter of the table, so its key order (which breaks ties) is kept.
    prices: pickBy(set.prices, (_, id) =>
      on.some(({ rule }) => pricesOf(rule).includes(id)),
    ),
    ungraded: ungradedOf({ ...set, rules: on.map((o) => o.rule) }, shown),
    findings: on
      .map((o) => o.rule)
      .filter((r) => graded(r) && isAudited(r))
      .map(shown),
    notCounted: asked.flatMap(({ rule, silenced }) =>
      leftOutOf(rule, { on: isOn(rule), silenced }),
    ),
    [FILTERED]: true as const,
  };
}

/** `scan` with every off rule's legacy scan field emptied. */
function blankOff<S extends object>(
  rules: readonly RuleSpec[],
  isOn: (rule: RuleSpec) => boolean,
  scan: S,
): S {
  return rules
    .filter((r) => !isOn(r))
    .reduce(
      (acc, r) =>
        r.runs === undefined && r.legacy ? blank(acc, r.legacy.scanField) : acc,
      scan,
    );
}

/** The scan a scorer may read: `ungraded` dropped, everything else as is. */
export function gradedView<S extends ScanInput>(
  scan: FilteredScan<S>,
): GradedView<Omit<FilteredScan<S>, "ungraded">> {
  const { ungraded: _shown, ...graded } = scan;
  return graded;
}
