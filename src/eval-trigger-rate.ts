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
 * WHY THE SKILL IS RESOLVED TWICE: `skill` is spelled as it FIRES on the eval's
 * harness (`<plugin>:<skill>` on Claude Code, the directory name on Codex), and
 * that spelling is the adapter's fact, read through `io.skillIds`. A typo, or
 * another harness's spelling, would never match a fire, so every run would
 * read "did not fire" and a should-not-fire gate would pass over a skill that
 * cannot be seen. It is refused when `cases(io)` runs, before any run, and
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
import * as R from "remeda";
import { aggregator, type Aggregator } from "./core/eval-kit/def.js";
import { frozenCopy } from "./core/eval-kit/piece.js";
import { experimental_skillFired } from "./core/eval-kit/scorers.js";
import { summary, where, type EvalParts } from "./core/eval-kit/pieces.js";
import type { RunRequest } from "./core/eval-kit/run.js";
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

/**
 * A skill argument: ONE literal id is held to this project's skill ids;
 * anything computed (a `string`, a template, a union) is left to the run-time
 * check.
 *
 * @public
 */
export type LiteralSkill<S extends string> =
  IsOneLiteral<S> extends true ? S & SkillId : S;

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
 * The request each trigger-rate case runs.
 *
 * @public
 */
export interface TriggerRequest extends RunRequest {
  readonly prompt: string;
  readonly plugin: string;
  readonly stubSkillBodies: true;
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
  /** The plugin's other skills, spelled as they fire. */
  readonly competitors: readonly string[];
  /** The plugin's name. */
  readonly namespace: string;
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
 * triggerRate's options.
 *
 * @public
 */
export type TriggerRateOptions<S extends string = string> = {
  /** The plugin dir whose skill is measured. */
  readonly plugin: string;
  /** The skill, spelled as it fires on the harness the run uses. */
  readonly skill: LiteralSkill<S>;
  /** Prompts the skill should fire on: at least one. */
  readonly prompts: readonly string[];
  /** Prompts it should not fire on: none, or at least one. */
  readonly irrelevant?: readonly string[];
  /** The tools a run approves in advance; the harness's default when left out. */
  readonly allowedTools?: readonly string[];
};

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
/** Every option but the plugin dir: what the report piece's lock key holds. */
const KeyFields = {
  skill: Schema.String,
  prompts: Prompts,
  irrelevant: Schema.optional(Prompts),
  allowedTools: Schema.optional(Schema.Array(Schema.String)),
};
/** Every option, parsed when `triggerRate(...)` is called. */
const Options = Schema.Struct({ plugin: Schema.String, ...KeyFields }).check(
  noRepeat,
);
type Parsed = Schema.Schema.Type<typeof Options>;
/**
 * The report piece's key, so its data is parsed data. The plugin dir is not
 * in it: a key is hashed as text, so an absolute path would make a lock
 * recorded in one checkout stale in every other. The lock hashes the plugin
 * by its content instead, in each request `task` builds.
 */
const ReportKeyStandard = Schema.toStandardSchemaV1(
  Schema.Struct(KeyFields).check(noRepeat),
);

const decode = Schema.decodeUnknownSync(Options);
/**
 * Parse every option from a frozen copy, so nothing a part reads is the
 * caller's object; an unknown option is refused, not stripped.
 */
function parseOptions(raw: unknown): Parsed {
  try {
    return decode(frozenCopy(raw), { onExcessProperty: "error" });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new TypeError(`triggerRate: ${why.replace(/\n\s*/g, " ")}`, {
      cause: e,
    });
  }
}

const isRelevant = (c: TriggerCase): boolean => c.set === "relevant";

/** Refuse a skill the plugin does not have, as it fires on this harness. */
function resolveSkill(o: Parsed, io: InputReader): void {
  const ids = io.skillIds(o.plugin);
  if (!ids.includes(o.skill))
    throw new TypeError(
      `triggerRate: skill "${o.skill}" is not a skill of ${io.pluginName(o.plugin)}; name the skill as it fires on this harness, one of: ${ids.join(", ")}`,
    );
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
    resolveSkill(o, info.io);
    return seal<TriggerWithFprReport>({
      ...base(s, info),
      competitors: info.io.skillIds(o.plugin).filter((id) => id !== o.skill),
      namespace: info.io.pluginName(o.plugin),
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
 * know is a `TypeError` here. The skill is resolved against the eval's harness
 * when `cases(io)` runs and again when the report runs.
 *
 * With `irrelevant` prompts the report also has `falsePositiveRate` and
 * `precision`. The parts carry `defaultModel: "sonnet"`; the eval's own
 * `model` wins, and a harness that picks its own model ignores it.
 *
 * @param o - the plugin, the skill as it fires, the prompts it should and
 *   should not fire on, and the tools a run approves
 *
 * @public
 */
export function triggerRate<const S extends string>(
  o: TriggerRateOptions<S> & { readonly irrelevant: readonly string[] },
): EvalParts<TriggerCase, boolean, TriggerWithFprReport>;
/**
 * Measure how often a skill fires on the prompts that should fire it.
 *
 * @param o - the plugin, the skill as it fires, the prompts it should fire on,
 *   and the tools a run approves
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
  return {
    cases: casesOf(o),
    task: (c): TriggerRequest => ({
      prompt: c.prompt,
      plugin: o.plugin,
      ...(o.allowedTools === undefined ? {} : { allowedTools: o.allowedTools }),
      stubSkillBodies: true,
    }),
    score: experimental_skillFired<TriggerCase>(o.skill),
    // Firing is a selection decision, measured on the model a user's session
    // most often runs; the eval's own `model` wins, and a harness that picks
    // its own model ignores it.
    defaultModel: "sonnet",
    report: aggregator<boolean, TriggerWithFprReport, TriggerCase>(
      {
        id: "testbud:triggerRate",
        key: R.omit(o, ["plugin"]),
        schema: ReportKeyStandard,
      },
      reportOf(o),
    ),
  };
}
/* eslint-enable no-redeclare */
