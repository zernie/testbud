/**
 * The TRIGGER-RATE battery: one eval's parts that measure how often a skill
 * fires on prompts that should fire it, and, given prompts that should not,
 * how often it fires anyway. Built only from the kit's public pieces
 * (`aggregator`, `stat`, `summary`, `where`, `experimental_skillFired`, `rate`,
 * `usage`), so a user's battery has what this one has.
 *
 * WHY THE OPTIONS ARE PARSED HERE, WHEN `triggerRate(...)` IS CALLED: one
 * schema parses ALL the options (an empty side, a duplicate or blank prompt,
 * an option it does not know) from a frozen copy, and every part reads that
 * parsed value. A check that lived in one part would be skipped by a
 * definition that replaced it, so there is none.
 *
 * WHY THE SKILL IS RESOLVED TWICE: `skill` is the author's own name for it, the
 * same on every harness, looked up among the skills the setup loads
 * (`io.skills`). A typo would never match a fire, so every run would read "did
 * not fire" and a should-not-fire gate would pass over a skill that cannot be
 * seen. It is refused when `cases(io)` runs, before any run, and
 * again when the report runs, so a definition that replaced `cases` meets it.
 *
 * Missing evidence never becomes a number: a run whose firing the adapter
 * cannot observe is "cannot tell", and without irrelevant prompts the
 * false-positive side and precision are unmeasured, not 0 and 1.
 *
 * Pure.
 */
import { seal } from "./core/future.js";
import * as Schema from "effect/Schema";
import { aggregator, type Aggregator } from "./core/eval-kit/def.js";
import { asBattery } from "./core/eval-kit/battery.js";
import type { LoadedSkill } from "./core/eval-kit/loaded-skills.js";
import { experimental_skillFired } from "./core/eval-kit/scorers.js";
import { summary, where, type EvalParts } from "./core/eval-kit/pieces.js";
import { AGENT_SETUP_FIELDS, type AgentSetup } from "./core/agent-setup.js";
import {
  batteryOptions,
  poolOf,
  selectionRun,
  skillIn,
} from "./eval-battery-options.js";
import type {
  Samples,
  InputReader,
  ReduceInput,
} from "./core/eval-kit/samples.js";
import { stat } from "./core/eval-kit/stat-build.js";
import type { Stat } from "./core/eval-kit/stat.js";
import {
  rate,
  usage,
  type RateValue,
  type UsageValue,
} from "./core/eval-kit/statistics.js";

/**
 * Filled by `testbud generate types`: the generated module augments this
 * interface with the project's skills, each spelled as it fires. Unfilled, a
 * skill id is a plain `string`, checked only at run time.
 *
 * @public
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- an interface a generated module augments
export interface Register {}

/**
 * A skill id of this project: the generated union, or `string` before
 * `generate types` has run.
 *
 * @public
 */
export type SkillIdOf<Reg> = Reg extends {
  readonly skills: infer S extends string;
}
  ? S
  : string;

/**
 * This project's skill ids.
 *
 * @public
 */
export type SkillId = SkillIdOf<Register>;

type IsUnion<S, U = S> = S extends unknown
  ? [U] extends [S]
    ? false
    : true
  : never;
/** True for exactly ONE string literal: not `string`, a template pattern, a union or `never`. */
type IsOneLiteral<S extends string> = [S] extends [never]
  ? false
  : IsUnion<S> extends true
    ? false
    : // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- `{}` is assignable to a record keyed by a pattern, never by a literal
      {} extends Record<S, 1>
      ? false
      : true;

/** How an author may write the skill `Id`: as it is, or by its name without the plugin. */
export type Written<Id extends string> = Id extends `${string}:${infer Name}`
  ? Id | Name
  : Id;

/**
 * A skill argument: ONE literal name is held to this project's skills, each by
 * its id or by its bare name; anything computed (a `string`, a template, a
 * union) is left to the run-time check.
 *
 * @public
 */
export type LiteralSkill<S extends string> =
  IsOneLiteral<S> extends true ? S & Written<SkillId> : S;

/**
 * One trigger-rate case: a prompt and the side it is on. Data a user may
 * write too, as a test of their own scorer or report over these cases does,
 * so it is not sealed.
 *
 * @public
 */
export interface TriggerCase {
  /** `relevant`: the skill should fire; `irrelevant`: it should not. */
  readonly set: "relevant" | "irrelevant";
  readonly prompt: string;
}

/**
 * The trigger-rate report. Every number is a `Stat`, so a run with no evidence
 * never reads as "did not fire".
 *
 * @public
 */
export interface TriggerReport {
  readonly "~unconstructible": never;
  /** How often the skill fired on the relevant prompts. */
  readonly rate: Stat<RateValue>;
  /** The same, per relevant prompt. */
  readonly perPrompt: readonly {
    readonly label: string;
    readonly value: Stat<RateValue>;
  }[];
  /** The other skills the runs load, which compete for each prompt, as `skills.fired` names them. */
  readonly competitors: readonly string[];
  /** The plugin that carries the skill; `null` for a skill of the project's own. */
  readonly namespace: string | null;
  /** Mean cost and duration over the scored runs. */
  readonly usage: UsageValue;
}

/**
 * The report when irrelevant prompts were given: it also measures firing where
 * the skill should not fire.
 *
 * @public
 */
export interface TriggerWithFprReport extends TriggerReport {
  readonly "~unconstructible": never;
  /** How often the skill fired on the irrelevant prompts. */
  readonly falsePositiveRate: Stat<RateValue>;
  /** Relevant fires over all fires; unmeasured when nothing fired. */
  readonly precision: Stat<number>;
}

/**
 * triggerRate's options: the setup every run starts in, in the words of a run
 * request, and what is measured in it.
 *
 * @public
 */
export interface TriggerRateOptions<
  S extends string = string,
> extends AgentSetup {
  /** The skill, by its own name; `<plugin>:<name>` where two loaded skills share the name. */
  readonly skill: LiteralSkill<S>;
  /** Prompts the skill should fire on: at least one. */
  readonly prompts: readonly string[];
  /** Prompts it should not fire on: none, or at least one. */
  readonly irrelevant?: readonly string[];
}

const Prompt = Schema.String.check(
  Schema.makeFilter((p: string) =>
    p.trim().length > 0 ? undefined : "a prompt must not be blank",
  ),
);
const Prompts = Schema.Array(Prompt).check(Schema.isMinLength(1));
const firstRepeat = (all: readonly string[]): string | undefined =>
  all.find((p, i) => all.indexOf(p) !== i);
const noRepeat = Schema.makeFilter(
  (o: {
    readonly prompts: readonly string[];
    readonly irrelevant?: readonly string[];
  }) => {
    const dup = firstRepeat([...o.prompts, ...(o.irrelevant ?? [])]);
    return dup === undefined
      ? undefined
      : `the prompt ${JSON.stringify(dup)} is listed twice: a prompt counts once, on one side (it cannot both fire and not fire)`;
  },
);
/** What is measured: what the report piece's lock key holds. */
const KeyFields = {
  skill: Schema.String,
  prompts: Prompts,
  irrelevant: Schema.optional(Prompts),
};
/** Every option, parsed when `triggerRate(...)` is called. */
const Options = Schema.Struct({ ...AGENT_SETUP_FIELDS, ...KeyFields }).check(
  noRepeat,
);
/** The options, the setup apart from what is measured in it. */
interface Parsed {
  readonly skill: string;
  readonly prompts: readonly string[];
  readonly irrelevant?: readonly string[];
  readonly setup: AgentSetup;
}
/**
 * The report piece's key, so its data is parsed data. The setup is not in it:
 * the lock hashes it in each request `task` builds, a directory by its
 * content.
 */
const ReportKey = Schema.Struct(KeyFields).check(noRepeat);
const ReportKeyStandard = Schema.toStandardSchemaV1(ReportKey);

const WHO = "triggerRate";

function parseOptions(raw: object): Parsed {
  const { skill, prompts, irrelevant, ...setup } = batteryOptions(
    WHO,
    Options,
    raw,
  );
  const asked = { skill, prompts };
  return {
    ...asked,
    ...(irrelevant === undefined ? {} : { irrelevant }),
    setup,
  };
}

const isRelevant = (c: TriggerCase): boolean => c.set === "relevant";

/** The measured skill among those the setup loads, and the others. */
function resolveSkill(
  o: Parsed,
  io: InputReader,
): { readonly skill: LoadedSkill; readonly competitors: readonly string[] } {
  const pool = poolOf(o.setup, io);
  const skill = skillIn(WHO, o.skill, pool);
  return {
    skill,
    competitors: pool.filter((s) => s.id !== skill.id).map((s) => s.id),
  };
}

/** Relevant fires over all fires; with no fire at all, cannot tell. */
const precisionOf = stat<boolean, number, TriggerCase>(
  { id: "testbud:precision" },
  (s, _from, info) => {
    const fires = s.filter((x) => x.value);
    const relevant = fires.filter((x) => isRelevant(x.case)).length;
    return fires.length === 0
      ? info.cannotTell("the skill fired on no prompt, relevant or not")
      : relevant / fires.length;
  },
);

/**
 * What precision is read over. With no irrelevant prompt every fire is
 * relevant, so precision would read 1 over no evidence: each run is
 * cannot-tell instead.
 */
const precisionSamples = (
  o: Parsed,
  s: Samples<TriggerCase, boolean>,
  info: ReduceInput,
): Samples<TriggerCase, boolean> =>
  o.irrelevant === undefined
    ? s.map<boolean>(() =>
        info.cannotTell(
          "no irrelevant prompt was planned: precision needs prompts the skill must not fire on",
        ),
      )
    : s;

/** The rate per relevant prompt, one row per case. */
const perPrompt: Aggregator<boolean, TriggerReport["perPrompt"], TriggerCase> =
  aggregator({ id: "testbud:perPrompt" }, (s, info) =>
    s
      .where(isRelevant)
      .byCase()
      .map((one) => ({
        label: one.case.prompt,
        value: rate<TriggerCase>()(one.samples, info),
      })),
  );

const base = summary({
  rate: where(isRelevant, rate<TriggerCase>()),
  perPrompt,
  usage: usage<TriggerCase>(),
});
const falsePositiveRate = where(
  (c: TriggerCase) => !isRelevant(c),
  rate<TriggerCase>(),
);

/** The report, which resolves the skill again: a replaced `cases` still meets it. */
const reportOf =
  (o: Parsed) =>
  (
    s: Samples<TriggerCase, boolean>,
    info: ReduceInput,
  ): TriggerWithFprReport => {
    const { skill, competitors } = resolveSkill(o, info.io);
    return seal<TriggerWithFprReport>({
      ...base(s, info),
      competitors,
      namespace: skill.plugin ?? null,
      falsePositiveRate: falsePositiveRate(s, info),
      precision: precisionOf(precisionSamples(o, s, info), info),
    });
  };

/** The cases: each relevant prompt, then each irrelevant one. */
const casesOf =
  (o: Parsed) =>
  (io: InputReader): readonly TriggerCase[] => {
    resolveSkill(o, io);
    return [
      ...o.prompts.map((prompt): TriggerCase => ({ set: "relevant", prompt })),
      ...(o.irrelevant ?? []).map(
        (prompt): TriggerCase => ({ set: "irrelevant", prompt }),
      ),
    ];
  };

/* eslint-disable no-redeclare -- TypeScript function overloads (the base
   no-redeclare rule, unlike @typescript-eslint/no-redeclare, flags them) */
/**
 * Measure how often a skill fires. Every option is parsed now: no prompt, an
 * empty irrelevant side, a blank or repeated prompt, or an option it does not
 * know is a `TypeError` here. The skill is looked up among those the setup loads
 * when `cases(io)` runs and again when the report runs.
 *
 * With `irrelevant` prompts the report also has `falsePositiveRate` and
 * `precision`. Where neither the options nor the eval names a model, the runs
 * use the one the harness's adapter names for a battery.
 *
 * @param o - the setup the runs start in, the skill, and the prompts it should
 *   and should not fire on
 *
 * @public
 */
export function triggerRate<const S extends string>(
  o: TriggerRateOptions<S> & { readonly irrelevant: readonly string[] },
): EvalParts<TriggerCase, boolean, TriggerWithFprReport>;
/**
 * Measure how often a skill fires on the prompts that should fire it.
 *
 * @param o - the setup the runs start in, the skill, and the prompts it should
 *   fire on
 *
 * @public
 */
export function triggerRate<const S extends string>(
  o: TriggerRateOptions<S> & { readonly irrelevant?: undefined },
): EvalParts<TriggerCase, boolean, TriggerReport>;
export function triggerRate(
  raw: TriggerRateOptions,
): EvalParts<TriggerCase, boolean, TriggerReport> {
  const o = parseOptions(raw);
  const { setup, ...asked } = o;
  // Firing is a selection decision, so it is measured on the model the adapter
  // names for a battery, not on the cheap one a task's run defaults to.
  return asBattery({
    cases: casesOf(o),
    task: (c: TriggerCase) => selectionRun(setup, c.prompt),
    score: experimental_skillFired<TriggerCase>(o.skill),
    report: aggregator<boolean, TriggerWithFprReport, TriggerCase>(
      { id: "testbud:triggerRate", key: asked, schema: ReportKeyStandard },
      reportOf(o),
    ),
  });
}
/* eslint-enable no-redeclare */
