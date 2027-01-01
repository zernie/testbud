/**
 * Puts a rule's answer in order for a run: every path from the repository root,
 * every finding with its price, every item at the severity its place has. What
 * is off there is gone, so nobody after this asks a severity again.
 */
import { weighed } from "./apply-rules.js";
import type { NotChecked, Remark, RepositoryFinding } from "./finding.js";
import type { RepoPath } from "./frame.js";
import type { NonEmpty } from "./harness-evidence.js";
import type { AnyFinding, Answer, Finding, RuleSpec } from "./rule.js";
import type { RuleSeverity } from "./types.js";

/** A severity that reports. */
export type Level = Exclude<RuleSeverity, false>;

/** What the config says of every rule, whatever the rule is. */
export interface RuleSettings {
  /** The severity at a path; of a finding about the repository, at none. */
  severityAt(rule: string, path: string | undefined): RuleSeverity;
  /** Whether the rule can fire anywhere. */
  mayFire(rule: string): boolean;
  /** The options written beside the rule's severity. */
  optionsOf(rule: string): object | undefined;
}

/** A finding whose path is from the repository root. */
export type PlacedFinding = AnyFinding & { readonly path: RepoPath };

/** One thing a rule said, at the severity its place has. */
export type GradedItem =
  | {
      readonly kind: "finding";
      readonly found: PlacedFinding;
      readonly sev: Level;
    }
  | { readonly kind: "note"; readonly found: PlacedFinding }
  | (RepositoryFinding & { readonly sev: Level })
  | (NotChecked & { readonly path: RepoPath })
  | Remark;

/** Where the answer's paths are, and who loads them. */
export interface Places {
  /** A path of the answer, from the repository root. */
  readonly at: (path: string) => RepoPath;
  /** The harnesses that load a file; each one of the run where none does. */
  readonly loading: (path: string) => NonEmpty<string>;
}

/** What grading needs besides the answer. */
export interface Grading extends Places {
  readonly rule: RuleSpec;
  readonly settings: RuleSettings;
}

/** The finding with its price, and its paths from the repository root. */
function placed(
  { rule, loading, at }: Grading,
  item: Finding<string>,
): PlacedFinding {
  const found = weighed(rule.weights, loading)(item);
  const related = found.related?.map((r) => ({ ...r, path: at(r.path) }));
  return {
    ...found,
    path: at(found.path),
    ...(related === undefined ? {} : { related }),
  };
}

/** A finding at its path's severity, or at its own ceiling where that is lower. */
function gradedFinding(
  { rule, settings }: Grading,
  found: PlacedFinding,
): readonly GradedItem[] {
  const at = settings.severityAt(rule.id, found.path);
  if (at === false) return [];
  if (found.kind === "note") return [{ kind: "note", found }];
  const sev = found.ceiling ?? at;
  if (sev === "error" || rule.atWarn === undefined)
    return [{ kind: "finding", found, sev }];
  return rule.atWarn === "silent" ? [] : [{ kind: "note", found }];
}

/** A finding about the repository, at the rule's own severity. */
function gradedRepository(
  { rule, settings }: Grading,
  item: RepositoryFinding,
): readonly GradedItem[] {
  const sev = settings.severityAt(rule.id, undefined);
  return sev === false ? [] : [{ ...item, sev }];
}

/** What could not be looked at, where the rule is on. */
function gradedUnchecked(
  { rule, settings, at }: Grading,
  item: NotChecked,
): readonly GradedItem[] {
  const path = at(item.path);
  return settings.severityAt(rule.id, path) === false
    ? []
    : [{ ...item, path }];
}

/** One item of an answer, graded; nothing where the rule is off for its place. */
function gradedItem(
  g: Grading,
  item: Answer<string>[number],
): readonly GradedItem[] {
  switch (item.kind) {
    case "finding":
    case "note":
      return gradedFinding(g, placed(g, item));
    case "repository":
      return gradedRepository(g, item);
    case "not-checked":
      return gradedUnchecked(g, item);
    default:
      return [item];
  }
}

/** Whether an item is something to fix. */
const isFound = ({ kind }: GradedItem): boolean =>
  kind === "finding" || kind === "note" || kind === "repository";

/** A rule's answer, graded; what stands beside findings goes when none is left. */
export function graded(
  g: Grading,
  answer: Answer<string>,
): readonly GradedItem[] {
  const items = answer.flatMap((item) => gradedItem(g, item));
  const found = items.some(isFound);
  return items.filter((i) => found || !("beside" in i));
}
