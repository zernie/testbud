/**
 * The SELECTION-MATRIX battery: one eval's parts that load a whole setup, run
 * each skill's own prompts against every skill of it, and record WHICH
 * skills fired. The result is a skill-by-skill matrix: its diagonal is
 * recall, and the rest is collision, one skill taking a sibling's prompt,
 * which a trigger rate (each skill on its own) cannot see. Built only from
 * the kit's public pieces (`scorer`, `aggregator`, `rate`, `usage`) and
 * `check.skill`, so a user's battery has what this one has.
 *
 * WHY THE OPTIONS ARE PARSED HERE, WHEN THE BATTERY IS CALLED: one schema
 * parses ALL the options (an empty prompt list, a blank or repeated prompt, a
 * skill named `every`, an option it does not know) from a copy, and every
 * part reads that parsed value. A check that lived in one part would be
 * skipped by a definition that replaced it.
 *
 * WHY THE SKILLS ARE RESOLVED TWICE: a skill is written by its author's own
 * name, the same on every harness, and looked up among the skills the setup
 * loads (`io.skills`). A typo would never match a fire, so its row would read
 * "never fired". It is refused when `cases(io)` runs, before any run, and
 * again when the report runs, so a definition that replaced `cases` meets it.
 *
 * WHY A BATTERY'S MODEL: selection is competitive, and a weaker model
 * under-selects, so where nobody names a model the runs use the one the
 * harness's adapter names for a battery (`./core/eval-kit/battery.ts`).
 *
 * Missing evidence never becomes a number: a run whose firing the adapter
 * cannot observe is "cannot tell" in every cell it would have filled.
 *
 * Pure.
 */
import * as Schema from "effect/Schema";
import { aggregator, scorer, type Scorer } from "./core/eval-kit/def.js";
import type { EvalParts } from "./core/eval-kit/pieces.js";
import type { Run } from "./core/eval-kit/run.js";
import { asBattery } from "./core/eval-kit/battery.js";
import { AGENT_SETUP_FIELDS, type AgentSetup } from "./core/agent-setup.js";
import {
  batteryOptions,
  poolOf,
  selectionRun,
  skillIn,
} from "./eval-battery-options.js";
import type {
  InputReader,
  ReduceInput,
  Samples,
} from "./core/eval-kit/samples.js";
import type { Stat } from "./core/eval-kit/stat.js";
import { isCannotTell } from "./core/eval-kit/cannot-tell.js";
import { experimental_skillFired } from "./core/eval-kit/scorers.js";
import {
  rate,
  usage,
  type RateValue,
  type UsageValue,
} from "./core/eval-kit/statistics.js";

const WHO = "experimental_selectionMatrix";

/**
 * One selection-matrix case: a prompt written for one skill, and every loaded
 * skill that competes for it, each as `skills.fired` names it.
 *
 * @public
 */
export interface SelectionCase {
  /** The skill the prompt is written for. */
  readonly skill: string;
  /** One prompt written for that skill. */
  readonly prompt: string;
  /** Every skill the runs load, read when `cases(io)` runs: the matrix's columns. */
  readonly pool: readonly string[];
}

/**
 * The selection-matrix report. `S` is a skill the prompts are written for.
 * Every number is a `Stat`, so a run with no evidence never reads as "did
 * not fire".
 *
 * @public
 */
export interface SelectionMatrixReport<S extends string = string> {
  /** Every skill the runs load, as `skills.fired` names it: the matrix's columns. */
  readonly skills: readonly string[];
  /** Per skill: how often it fired on its own prompts (the diagonal). */
  readonly recall: { readonly [K in S]: Stat<RateValue> };
  /** Per skill: how often another loaded skill fired on its prompts. */
  readonly collision: { readonly [K in S]: Stat<RateValue> };
  /** Per skill, per loaded skill: how often that one fired on its prompts. */
  readonly matrix: {
    readonly [K in S]: { readonly [column: string]: Stat<RateValue> };
  };
  /** Over every run: how often a skill other than the prompt's fired. */
  readonly collisionRate: Stat<RateValue>;
  /** Mean cost and duration over the scored runs. */
  readonly usage: UsageValue;
}

/**
 * experimental_selectionMatrix's options: the setup every run starts in, in
 * the words of a run request, and the prompts written for its skills.
 *
 * @public
 */
export interface SelectionMatrixInput<
  S extends string = string,
> extends AgentSetup {
  /**
   * The prompts written for each skill, keyed by the skill's own name
   * (`<plugin>:<name>` where two loaded skills share it): at least one skill,
   * at least one prompt each.
   */
  readonly prompts: { readonly [K in S]: readonly string[] };
}

const Prompt = Schema.String.check(
  Schema.makeFilter((p: string) =>
    p.trim().length > 0 ? undefined : "a prompt must not be blank",
  ),
);
const firstRepeat = (all: readonly string[]): string | undefined =>
  all.find((p, i) => all.indexOf(p) !== i);
const noRepeat = Schema.makeFilter(
  (byRow: Readonly<Record<string, readonly string[]>>) => {
    const dup = firstRepeat(Object.values(byRow).flat());
    return dup === undefined
      ? undefined
      : `the prompt ${JSON.stringify(dup)} is listed twice: a prompt is written for one skill, once`;
  },
);
const someRow = Schema.makeFilter(
  (byRow: Readonly<Record<string, readonly string[]>>) =>
    Object.keys(byRow).length > 0
      ? undefined
      : "no skill has prompts: name at least one skill and the prompts written for it",
);
/** `every` is the gate's claim over a record, so a report keyed by it could not be gated. */
const notEvery = (id: string): string | undefined =>
  id === "every"
    ? 'a skill named "every" cannot key the report: `every` is the gate\'s claim over a record'
    : undefined;
const KeyFields = {
  prompts: Schema.Record(
    Schema.String.check(Schema.makeFilter(notEvery)),
    Schema.Array(Prompt).check(Schema.isMinLength(1)),
  ).check(someRow, noRepeat),
};
const Options = Schema.Struct({ ...AGENT_SETUP_FIELDS, ...KeyFields });
type Rows = Schema.Schema.Type<typeof KeyFields.prompts>;
/** The options, the setup apart from what is measured in it. */
interface Parsed {
  readonly prompts: Rows;
  readonly setup: AgentSetup;
}
/** The report piece's key: the lock hashes the setup in each request `task` builds. */
const KeyStandard = Schema.toStandardSchemaV1(Schema.Struct(KeyFields));
/** The scorer's key: the check it runs for each skill it is written for. */
const RowsStandard = Schema.toStandardSchemaV1(
  Schema.Struct({
    rows: Schema.Array(
      Schema.Struct({ kind: Schema.Literal("skill"), id: Schema.String }),
    ),
  }),
);

function parseOptions(raw: object): Parsed {
  const { prompts, ...setup } = batteryOptions(WHO, Options, raw);
  return { prompts, setup };
}

const rowsOf = (o: Parsed): readonly string[] => Object.keys(o.prompts);

/** The loaded skills, and the one each row names. */
interface Pool {
  readonly ids: readonly string[];
  readonly idOf: ReadonlyMap<string, string>;
}

/** Why the skills a setup loads make no matrix, or undefined. */
const noMatrix = (ids: readonly string[]): string | undefined =>
  ids.length < 2
    ? `the setup loads ${String(ids.length)} skill: a selection matrix needs at least two, so one can take another's prompt`
    : ids.map(notEvery).find((why) => why !== undefined);

/** Why two rows name one skill, or undefined. */
function rowTwice(idOf: ReadonlyMap<string, string>): string | undefined {
  const ids = [...idOf.values()];
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (twice === undefined) return undefined;
  const words = [...idOf].flatMap(([word, id]) => (id === twice ? word : []));
  return `${words.join(" and ")} name one skill: write its prompts under one of them`;
}

/** The skills the setup loads, once every row names one of them; else a refusal. */
function matrixPool(o: Parsed, io: InputReader): Pool {
  const pool = poolOf(o.setup, io);
  const idOf = new Map(
    rowsOf(o).map((row) => [row, skillIn(WHO, row, pool).id] as const),
  );
  const ids = pool.map((s) => s.id);
  const why = noMatrix(ids) ?? rowTwice(idOf);
  if (why !== undefined) throw new TypeError(`${WHO}: ${why}`);
  return { ids, idOf };
}

/** Which skills of the pool resolved on the run; cannot tell when one cannot be told. */
const firedIn = (o: Parsed): Scorer<readonly string[], SelectionCase> =>
  scorer<readonly string[], SelectionCase, Pick<Run, "skills">>(
    {
      id: "testbud:selectionFired",
      key: { rows: rowsOf(o).map((id) => ({ kind: "skill", id })) },
      schema: RowsStandard,
      requires: ["skillFiring"],
    },
    async (run, ctx) => {
      const seen = await Promise.all(
        ctx.case.pool.map(async (id) => ({
          id,
          r: await experimental_skillFired<SelectionCase>(id)(run, ctx),
        })),
      );
      const blind = seen.find((x) => isCannotTell(x.r));
      if (blind !== undefined && isCannotTell(blind.r))
        return ctx.cannotTell(blind.r.why);
      return seen.filter((x) => x.r === true).map((x) => x.id);
    },
  );

const isIds = (v: unknown): v is readonly string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/** The runs' fired skills, a value that is not a list of skill ids being cannot-tell. */
const firesOf = (
  s: Samples<SelectionCase, readonly string[]>,
  info: ReduceInput,
): Samples<SelectionCase, readonly string[]> =>
  s.map((v) =>
    isIds(v)
      ? v
      : info.cannotTell(
          `the score is ${JSON.stringify(v)}, not the list of skills that fired`,
        ),
  );

const byRow = <T>(
  rows: readonly string[],
  f: (row: string) => T,
): Readonly<Record<string, T>> =>
  Object.fromEntries(rows.map((row) => [row, f(row)]));

type Fires = Samples<SelectionCase, readonly string[]>;
/** Whether a run counts, given the skills that fired on it and its case. */
type Hit = (ids: readonly string[], c: SelectionCase) => boolean;

/** The share of `of`'s runs on which `hit` holds. */
const shareOf = (of: Fires, hit: Hit, info: ReduceInput): Stat<RateValue> =>
  rate<SelectionCase>()(
    of.map((ids, x) => hit(ids, x.case)),
    info,
  );

/** A skill other than the prompt's fired. */
const sibling: Hit = (ids, c) => ids.some((id) => id !== c.skill);

/** Recall, collision and the matrix row of each skill that has prompts. */
function rowsReport(
  o: Parsed,
  at: { readonly pool: Pool; readonly fires: Fires },
  info: ReduceInput,
): Pick<SelectionMatrixReport, "recall" | "collision" | "matrix"> {
  const { pool, fires } = at;
  const share = (row: string, hit: Hit) =>
    shareOf(
      fires.where((c) => c.skill === pool.idOf.get(row)),
      hit,
      info,
    );
  const fired =
    (id: string | undefined): Hit =>
    (ids) =>
      id !== undefined && ids.includes(id);
  return {
    recall: byRow(rowsOf(o), (row) => share(row, fired(pool.idOf.get(row)))),
    collision: byRow(rowsOf(o), (row) => share(row, sibling)),
    matrix: byRow(rowsOf(o), (row) =>
      byRow(pool.ids, (col) => share(row, fired(col))),
    ),
  };
}

/** The report, which resolves the skills again: a replaced `cases` still meets it. */
const reportOf =
  (o: Parsed) =>
  (s: Fires, info: ReduceInput): SelectionMatrixReport => {
    const pool = matrixPool(o, info.io);
    const fires = firesOf(s, info);
    return {
      skills: pool.ids,
      ...rowsReport(o, { pool, fires }, info),
      collisionRate: shareOf(fires, sibling, info),
      usage: usage<SelectionCase>()(s, info),
    };
  };

/** The cases: each skill's prompts, in the order the options list them. */
const casesOf =
  (o: Parsed) =>
  (io: InputReader): readonly SelectionCase[] => {
    const { ids: pool, idOf } = matrixPool(o, io);
    return Object.entries(o.prompts).flatMap(([row, prompts]) =>
      prompts.map(
        (prompt): SelectionCase => ({
          skill: idOf.get(row) ?? row,
          prompt,
          pool,
        }),
      ),
    );
  };

/**
 * Measure which of a setup's skills fire on the prompts written for each
 * one: a skill-by-skill matrix whose diagonal is recall and whose rest is
 * collision, one skill taking a sibling's prompt. Every option is parsed now:
 * no skill, an empty or blank prompt list, a prompt listed twice, or an
 * option it does not know is a `TypeError` here. The skills are looked up
 * among those the setup loads when `cases(io)` runs and again when the report
 * runs. Skill bodies are stubbed, so a run stops at selection.
 *
 * Where neither the options nor the eval names a model, the runs use the one
 * the harness's adapter names for a battery.
 *
 * @param o - the setup the runs start in, and the prompts written for each
 *   skill, keyed by its name
 *
 * @experimental The report's shape (a record per skill, the matrix keyed by
 * column) and the default model have met one plugin; they may change.
 *
 * @beta
 */
/* eslint-disable no-redeclare -- a TypeScript overload (the base no-redeclare
   rule, unlike @typescript-eslint/no-redeclare, flags it): the signature types
   the report by the skills the prompts name */
export function experimental_selectionMatrix<const S extends string>(
  o: SelectionMatrixInput<S>,
): EvalParts<SelectionCase, readonly string[], SelectionMatrixReport<S>>;
export function experimental_selectionMatrix(
  raw: SelectionMatrixInput,
): EvalParts<SelectionCase, readonly string[], SelectionMatrixReport> {
  const o = parseOptions(raw);
  return asBattery({
    cases: casesOf(o),
    task: (c: SelectionCase) => selectionRun(o.setup, c.prompt),
    score: firedIn(o),
    report: aggregator<readonly string[], SelectionMatrixReport, SelectionCase>(
      {
        id: "testbud:selectionMatrix",
        key: { prompts: o.prompts },
        schema: KeyStandard,
      },
      reportOf(o),
    ),
  });
}
/* eslint-enable no-redeclare */
