/**
 * The `context-truncation` rule for `lint`: each instruction file the harness
 * loads after launch, against the harness's per-file cut (the detector is
 * core's `checkOnDemandFiles`, which `audit` runs too). Prints one line per
 * file over the cut, annotates it, and returns the counts `lint` sums.
 *
 * No baseline, on purpose: over the cut, rules are lost, not just paid for, so
 * no recorded size may accept such a file. That is the difference from
 * `context-creep`, whose findings are about weight and can be baselined.
 */
import { kindOfSeverity, plain, type LogEntry } from "./lint-findings.js";
import { onDemandRemedy } from "./core/instruction-remedies.js";
import {
  formatOnDemandOver,
  type OnDemandCheck,
} from "./core/on-demand-limits.js";
import type { RuleSeverity } from "./core/types.js";

/** The files over one harness's own cut. */
export interface HarnessOnDemand {
  readonly harness: string;
  readonly check: OnDemandCheck;
}

/** What {@link checkOnDemandLimit} takes. */
export interface OnDemandLimitOptions<R extends string = string> {
  /** The rule's id, printed on every finding so the reader knows what to configure. */
  readonly ruleId: R;
  /** The rule's severity for a file at `path`, with `overrides` applied. */
  readonly severityAt: (path: string) => RuleSeverity;
  /** Whether the rule is on anywhere (in `rules` or some override). */
  readonly mayFire: boolean;
  /** The scanned bundle (`.` = the whole repository); files outside it are not reported. */
  readonly scope: string;
  /** Every harness that reads the repository; called only when the rule is on. */
  readonly measure: () => readonly HarnessOnDemand[];
}

const HEADER = "Context truncation (files loaded after launch):";

/** Whether a repo-relative path is the scanned bundle or inside it. */
const inScope = (path: string, scope: string): boolean =>
  scope === "." || path === scope || path.startsWith(`${scope}/`);

/** One finding per in-scope file over the cut: its path, its line with the fix. */
export interface OnDemandFinding {
  readonly path: string;
  readonly line: string;
}

/** A finding, and the harness whose cut it is over. */
interface Owned extends OnDemandFinding {
  readonly harness: string;
}

/** One finding per in-scope file over the cut, the fix appended. */
export function onDemandLimitFindings(
  check: Extract<OnDemandCheck, { kind: "checked" }>,
  scope: string,
  ruleId: string,
): readonly OnDemandFinding[] {
  const cure = onDemandRemedy(check.rule.excludeSetting);
  return check.over
    .filter((f) => inScope(f.path, scope))
    .map((f) => ({
      path: f.path,
      line: `[${ruleId}] ${formatOnDemandOver(f, check)}. ${cure}`,
    }));
}

/** Loud, never a silent pass: the harness may cut, testbud does not know where. */
const notApplicable = (harness: string): LogEntry<never> =>
  plain(`\n${HEADER}\n\n  – n/a — ${harness} has no modelled per-file cut`);

/** The findings of one harness; named on each line when several are checked. */
function findingsOf(
  { harness, check }: HarnessOnDemand,
  opts: OnDemandLimitOptions,
  several: boolean,
): readonly Owned[] {
  if (check.kind === "not-modelled") return [];
  const found = onDemandLimitFindings(check, opts.scope, opts.ruleId);
  return found.map((f) => ({
    ...f,
    harness,
    line: several ? `${f.line} (${harness})` : f.line,
  }));
}

/** One file's line and annotation; nothing where the rule is off. */
function entriesOf<R extends string>(
  { ruleId, severityAt }: OnDemandLimitOptions<R>,
  f: Owned,
): readonly LogEntry<R>[] {
  const sev = severityAt(f.path);
  if (sev === false) return [];
  const level = kindOfSeverity(sev);
  return [
    {
      kind: "finding",
      finding: {
        rule: ruleId,
        kind: level,
        message: f.line,
        count: 1,
        harnesses: [f.harness],
      },
      annotations: [{ level, message: f.line }],
    },
  ];
}

/** What the rule says for `lint`: each file over a cut, graded by its path. */
export function checkOnDemandLimit<R extends string>(
  opts: OnDemandLimitOptions<R>,
): readonly LogEntry<R>[] {
  if (!opts.mayFire) return [];
  const measured = opts.measure();
  const unmodelled = measured.filter((m) => m.check.kind === "not-modelled");
  const several = measured.length - unmodelled.length > 1;
  const said = measured
    .flatMap((m) => findingsOf(m, opts, several))
    .flatMap((f) => entriesOf(opts, f));
  return [
    ...unmodelled.map((m) => notApplicable(m.harness)),
    ...(said.length === 0 ? [] : [plain(`\n${HEADER}\n`), ...said]),
  ];
}
