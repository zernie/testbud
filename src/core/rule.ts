/**
 * THE RULE PORT — what a lint rule IS, as core sees it. Core declares it; each
 * rule implements it as a module in `src/rules/<id>.ts`; `src/rules/index.ts`
 * assembles the set; and only a composition root (`src/cli-main.ts`, the
 * browser demo's entry) hands that set to the generic machinery here — the
 * config schema (`configFor`), the presets, `init`'s policy, and (next) the
 * scan's rule findings. The same shape as the harness ports: core never imports
 * a rule, never spells a rule id and never names a group, and three ESLint
 * fences hold that (`local/no-rule-ids`, `local/no-group-names`, the
 * `boundaries` rule layer — see `eslint.config.mjs`).
 *
 * WHY NOT A REGISTRY IN CORE. One was proposed and rejected (2026-10-14): a
 * `core/rule-registry.ts` importing every rule moves the list into one file but
 * leaves core depending on the rules, which is the dependency this port exists
 * to remove (`.claude/skills/hexagonal-architecture/SKILL.md`, mistake 2).
 *
 * WHY THE DETECTOR STAYS IN CORE. A detector (`skillResourceIssues`,
 * `lethalTrifectaIssues`) is a domain capability — a pure function over a
 * parsed artifact, shared by `lint` and `audit` (one-detector-no-drift). What a
 * rule module adds is the POLICY around it: its id, group, default, cure, and
 * how a finding reads.
 *
 * Harness-agnostic data; no adapter fact.
 */
import type { z } from "zod";
import type { NonEmpty } from "./harness-evidence.js";
import type { PriceTable } from "./price.js";
import type { AnyFinding, Answer } from "./finding.js";
import type { EditedFile, RepoFacts } from "./repo-facts.js";
import type { ScanInput } from "./scan-input.js";
import type { Weights } from "./weight-by-kind.js";

export type {
  AnyFinding,
  Answer,
  Finding,
  FindingFix,
  FindingPlace,
} from "./finding.js";
export type { EditedFile, RepoFacts } from "./repo-facts.js";
export type {
  DocumentedCommands,
  ScanInput,
  ToolNameIssue,
} from "./scan-input.js";

/**
 * The decidability class of a defect — the single fact that sets its ceiling.
 *
 * - `structural-closed` — decidable from the artifact's own content over a CLOSED
 *   vocabulary; a TYPE could make it impossible for authors who route through the
 *   typed constructor. Ceiling: unrepresentable / won't-typecheck.
 * - `external-decidable` — decidable, but needs the EXTERNAL world (the
 *   filesystem, a linter catalog, another file/server). No type can read those,
 *   so the ceiling is a hard ERROR at compile-cross-ref or lint — never a type.
 * - `heuristic-behavioral` — undecidable or a fuzzy proxy ("are these too
 *   similar?", "does this fire?"). Ceiling: a WARNING or a model-MEASUREMENT. By
 *   the math, not by laziness; an `error` here would cry wolf.
 *
 * The bucket is the CEILING; `defaultSeverity` is where the rule sits TODAY. A
 * bucket-A/B rule at `warn` is a CANDIDATE for promotion to `error`; a bucket-C
 * rule at `warn` is permanent.
 */
export type RuleBucket =
  | "structural-closed"
  | "external-decidable"
  | "heuristic-behavioral";

/**
 * The strongest severity a rule of this bucket may run at in lint. A preset
 * never raises a rule past it (#950): a heuristic at `error` cries wolf.
 */
export function bucketCeiling(bucket: RuleBucket): "error" | "warn" {
  switch (bucket) {
    case "structural-closed":
    case "external-decidable":
      return "error";
    case "heuristic-behavioral":
      return "warn";
  }
}

/**
 * The artifact surface a rule reads (coarse; a rule may span several). The
 * first is the one it needs: where no harness of the run has it, the rule does
 * not apply.
 */
export type RuleSurface =
  | "instruction"
  | "skill"
  | "subagent"
  | "hook"
  | "output-style"
  | "mcp"
  | "plugin"
  | "docs";

/** Where a rule sits by default — `"off"` is the normalized form of `false`. */
export type RuleDefaultSeverity = "error" | "warn" | "off";

/**
 * What fixes a rule's finding: `"edit"` (the user edits their own file), a CLI
 * verb, or a public export. Data, so a test can hold the line that a rule ON by
 * default is never curable only through an `experimental_` export.
 */
export type RuleCure =
  | "edit"
  | { readonly cli: "compile" | "init" }
  | { readonly export: string };

/** What every rule declares: its policy, whatever it reads. */
interface RulePolicy {
  /** The rule's id: its key in `.testbudrc.json#rules` and its doc's file name. */
  readonly id: string;
  /**
   * The rule's GROUP — a key of the group record the root hands in
   * (`src/rules/groups.ts`). Membership is this field; every list of a group's
   * rules is derived from it.
   */
  readonly group: string;
  /** The decidability class → the rule's strongest possible ceiling. */
  readonly bucket: RuleBucket;
  /** The artifact surface(s) the rule reads (non-empty). */
  readonly surface: readonly RuleSurface[];
  /** Where the rule sits by default today (≤ the bucket's ceiling). */
  readonly defaultSeverity: RuleDefaultSeverity;
  /** One-line "what it checks" (tracks the docs matrix row). */
  readonly summary: string;
  /** The shared pure detector function (one-detector-no-drift traceability). */
  readonly detector: string;
  /**
   * The upstream construct that makes this SAME defect impossible for authors
   * who route through it — a TYPE (structural-closed) or a COMPILE cross-ref.
   */
  readonly upstreamPrevention?: string;
  /** What fixes a finding. */
  readonly cure: RuleCure;
  /**
   * The schema of the rule's options, when it takes any: the config then
   * accepts `["warn" | "error", options]` beside a bare severity.
   */
  readonly options?: z.ZodType;
  /**
   * What each kind of the rule's findings weighs, or `"free"`. Required, so a
   * rule never costs nothing by accident. A rule whose group is not graded is
   * always free (`src/rules/index.ts` holds both, and that every price exists,
   * by type).
   */
  readonly weights: Weights<string>;
  /**
   * The rule tells the reader something testbud cannot judge: its findings are
   * printed with `⚠` and never counted as a structural issue. `lint` is not
   * affected, the rule's severity decides there.
   */
  readonly advisory?: true;
  /**
   * What `lint` does with a finding at `warn`, where that is not a warning:
   * `silent`, another command already says it; `note`, it is printed with `ℹ`
   * and never counted. At `error` every rule's finding counts.
   */
  readonly atWarn?: "silent" | "note";
  /**
   * How `lint` prints the findings, where that is not the heading `<id>:` and
   * an annotation at the finding's file. Words only: what counts, and at which
   * severity, is the same for every rule.
   */
  readonly printed?: {
    readonly heading?: string;
    /**
     * `"no-file"`: the annotation stands at no file of the pull request;
     * `"never"`: there is none; `together`: there is one for them all, their
     * count and these words.
     */
    readonly annotated?: "no-file" | "never" | { readonly together: string };
    /** What `--summary` calls them; rules with the same words are one count. */
    readonly summary?: { readonly what: string; readonly only?: "errors" };
    /** How many findings the log shows one by one; every output counts them all. */
    readonly atMost?: number;
    /** The characters of a message the log shows; every other output has all of it. */
    readonly longest?: number;
  };
}

/** A harness capability a rule cannot do without. */
export type RuleNeed = "subagents" | "shellHooks";

/**
 * A rule asked once per plugin of the run (the lint target, and each nested
 * plugin), about what the harnesses load from it.
 */
interface PerPluginRule {
  readonly runs: "per-plugin";
  /**
   * What the rule says of one plugin. Pure. A finding names its kind
   * (`weighedAs`), and only the table of {@link RulePolicy.weights} says what
   * that costs. `options` is what the rule's own schema parsed.
   */
  findings(scan: ScanInput, options: unknown): Answer<string>;
  /**
   * Where no harness of the run has it, `lint` says "n/a" and does not ask the
   * rule. Absent: the rule is asked on every harness.
   */
  readonly needs?: RuleNeed;
  /** The one line for all its findings that are {@link Finding.inherited}. */
  readonly inherited?: (found: NonEmpty<AnyFinding>) => string;
  /**
   * The scan fields a report shows beside this rule's findings, cut to the
   * paths it fires at. Never for the grade, which reads findings alone.
   */
  readonly shown?: (
    scan: ScanInput,
    firesAt: (path: string) => boolean,
  ) => Readonly<Partial<ScanInput>>;
  /**
   * `audit` does not ask this rule: it still prints the same scan field its
   * own way, and would say everything twice.
   * TODO(#1755): let `audit` ask every rule, and drop this field.
   */
  readonly inAudit?: false;
}

/** A rule asked once per run, about the repository as a whole. */
interface OnceRule {
  readonly runs: "once";
  /**
   * What the rule says of the repository. It asks {@link RepoFacts} for what it
   * reads, so a fact no rule asks for is never computed.
   */
  findings(
    repo: RepoFacts,
    options: unknown,
  ): Answer<string> | Promise<Answer<string>>;
}

/** A rule asked when the agent edits a file (a hook), never by `lint`. */
interface OnEditRule {
  readonly runs: "on-edit";
  findings(
    edit: EditedFile,
    options: unknown,
  ): Answer<string> | Promise<Answer<string>>;
}

/**
 * A lint rule, declared — the ESLint `meta` pattern, one module per rule
 * (`src/rules/<id>.ts`). WHEN it runs decides WHAT it may read: a rule asked
 * once cannot read one plugin's scan, and a per-plugin rule cannot read the
 * repository.
 */
export type RuleSpec = RulePolicy & (PerPluginRule | OnceRule | OnEditRule);

/** The rules asked at one moment. */
export type RuleThatRuns<When extends RuleSpec["runs"]> = Extract<
  RuleSpec,
  { readonly runs: When }
>;

/**
 * A rule GROUP — keyed by confidence, so membership says how far a rule may be
 * trusted. The concrete record is outer-layer data (`src/rules/groups.ts`);
 * core reads only these fields.
 */
export interface RuleGroupSpec {
  /**
   * Whether the group's findings may move the audit score. An ungraded group's
   * findings are shown apart and never summed.
   */
  readonly graded: boolean;
  /** How a report heads the group's block. */
  readonly label: string;
  /** One line under the label, when the label alone does not say enough. */
  readonly blurb?: string;
  /**
   * The preset that turns the group up, and the severity it sets. A preset is
   * a name `.testbudrc.json#extends` and `--preset=` accept.
   */
  readonly preset?: {
    readonly name: `${string}:${string}`;
    readonly severity: "error" | "warn";
  };
  /**
   * What `testbud init` does with the group: `"extends"` — writes its preset
   * into `extends` (the group a fresh repo gates on); `"--strict"` — writes its
   * rules at `error` only under that flag. Absent: `init` writes nothing.
   */
  readonly init?: "extends" | "--strict";
}

/** A group record, as the root hands it in. */
export type RuleGroups = Readonly<Record<string, RuleGroupSpec>>;

/** The kinds a rule's table weighs; `never` for a free rule. */
type DeclaredKind<W> = W extends string ? never : keyof W & string;

/** What the rule's own schema parses its options into. */
type OptionsOf<S> = S extends { readonly options: z.ZodType<infer O> }
  ? O
  : undefined;

/** What a rule asked at each moment reads. */
interface Reads {
  readonly "per-plugin": ScanInput;
  readonly once: RepoFacts;
  readonly "on-edit": EditedFile;
}

/**
 * What a rule may return: findings of the kinds it weighs, with no weight.
 * `unknown` for the port itself, so that while `S` is being inferred the port
 * alone types the parameters of `findings`.
 */
type DeclaredFindings<S extends RuleSpec> = RuleSpec extends S
  ? unknown
  : S extends {
        readonly runs: infer When extends keyof Reads;
      }
    ? {
        readonly findings: (
          reads: Reads[When],
          options: OptionsOf<S>,
        ) => When extends "per-plugin"
          ? Answer<DeclaredKind<S["weights"]>>
          :
              | Answer<DeclaredKind<S["weights"]>>
              | Promise<Answer<DeclaredKind<S["weights"]>>>;
      }
    : unknown;

/** Only {@link defineRule} writes it: not exported, so nothing else can. */
const DECLARED: unique symbol = Symbol("declared by defineRule");

/** A rule that went through {@link defineRule}: the one kind a set may list. */
export type Declared<S extends RuleSpec = RuleSpec> = S & {
  readonly [DECLARED]: true;
};

/**
 * Declare a rule, keeping its literal types (the id, the options schema) so the
 * set's precise config type can be derived from it. A finding of a kind the rule
 * does not weigh, or with a weight written on it, does not compile.
 */
export function defineRule<const S extends RuleSpec>(
  spec: S & DeclaredFindings<S>,
): Declared<S> {
  return { ...spec, [DECLARED]: true };
}

/** A rule set as the root hands it to core: the rules, their groups, the prices. */
export interface RuleSet {
  readonly rules: readonly RuleSpec[];
  readonly groups: RuleGroups;
  readonly prices: PriceTable;
}

/** The ids of a rule set, as a union. */
export type RuleIdOf<R extends readonly RuleSpec[]> = R[number]["id"];

/** A rule's shipped default, as the config spells it (`false` for off). */
export function configDefault(rule: RuleSpec): "warn" | "error" | false {
  return rule.defaultSeverity === "off" ? false : rule.defaultSeverity;
}

/** Every rule's shipped default, keyed by id. */
export function defaultSeverities(
  rules: readonly RuleSpec[],
): Readonly<Record<string, "warn" | "error" | false>> {
  return Object.fromEntries(rules.map((r) => [r.id, configDefault(r)]));
}

/**
 * What `testbud init` writes, derived from the groups' `init` fields — so
 * `init` follows the group record instead of carrying its own lists.
 */
export interface InitPolicy {
  /** The preset `init` writes into `extends`. */
  readonly preset: string;
  /** Every preset name, so `init` can read an existing `extends`. */
  readonly presets: readonly string[];
  /**
   * The rules that preset RAISES (its rules whose default is not already the
   * preset's severity) — what `--warn-only` writes at `warn` instead.
   */
  readonly presetRules: readonly string[];
  /**
   * The rules `init --strict` writes at `error`: the `--strict` groups' rules
   * that are ON by default. An opt-in rule (off by default, e.g. one that does
   * nothing without its options) stays opt-in.
   */
  readonly strictRules: readonly string[];
}

/** {@link InitPolicy} from a rule set and its groups. */
export function initPolicyOf(
  rules: readonly RuleSpec[],
  groups: RuleGroups,
): InitPolicy {
  const extended = Object.values(groups).find((g) => g.init === "extends");
  const inGroup = (init: RuleGroupSpec["init"]) =>
    rules.filter((r) => groups[r.group]?.init === init);
  return {
    preset: extended?.preset?.name ?? "",
    presets: Object.values(groups).flatMap((g) =>
      g.preset ? [g.preset.name] : [],
    ),
    presetRules: inGroup("extends")
      .filter((r) => r.defaultSeverity !== extended?.preset?.severity)
      .map((r) => r.id),
    strictRules: inGroup("--strict")
      .filter((r) => r.defaultSeverity !== "off")
      .map((r) => r.id),
  };
}
