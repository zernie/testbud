/**
 * The SELECTION-MATRIX battery: one eval's parts that install a whole plugin,
 * run each skill's own prompts against every skill of it, and record WHICH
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
 * WHY THE SKILLS ARE RESOLVED TWICE: a skill is spelled as it FIRES on the
 * eval's harness (`<plugin>:<skill>` on Claude Code, the directory name on
 * Codex), and that spelling is the adapter's fact, read through
 * `io.skillIds`. A typo would never match a fire, so its row would read
 * "never fired". It is refused when `cases(io)` runs, before any run, and
 * again when the report runs, so a definition that replaced `cases` meets it.
 *
 * WHY A DEFAULT MODEL: selection is competitive, and a weaker model
 * under-selects, so the battery runs on Sonnet unless the eval names a model
 * (`model` written after the spread), the default the older
 * `measureSelectionMatrix` had.
 *
 * Missing evidence never becomes a number: a run whose firing the adapter
 * cannot observe is "cannot tell" in every cell it would have filled.
 *
 * Pure.
 */
import * as Schema from "effect/Schema";
import { aggregator, scorer, type Scorer } from "./core/eval-kit/def.js";
import type { EvalParts } from "./core/eval-kit/pieces.js";
import type { Run, RunRequest } from "./core/eval-kit/run.js";
import { experimental_keyDir } from "./core/eval-kit/piece.js";
import { KEY_DIR } from "./core/spec-field.js";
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

/** The model the battery's runs use when the eval names none. */
const DEFAULT_MODEL = "sonnet";

/**
 * One selection-matrix case: a prompt written for one skill, and every skill
 * of the plugin that competes for it.
 *
 * @public
 */
export interface SelectionCase {
  /** The skill the prompt is written for, as it fires: the matrix's row. */
  readonly skill: string;
  /** One prompt written for that skill. */
  readonly prompt: string;
  /** Every skill of the plugin, as it fires, read when `cases(io)` runs: the matrix's columns. */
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
  /** Every skill of the plugin, as it fires: the matrix's columns. */
  readonly skills: readonly string[];
  /** Per skill: how often it fired on its own prompts (the diagonal). */
  readonly recall: { readonly [K in S]: Stat<RateValue> };
  /** Per skill: how often another skill of the plugin fired on its prompts. */
  readonly collision: { readonly [K in S]: Stat<RateValue> };
  /** Per skill, per skill of the plugin: how often that one fired on its prompts. */
  readonly matrix: {
    readonly [K in S]: { readonly [column: string]: Stat<RateValue> };
  };
  /** Over every run: how often a skill other than the prompt's fired. */
  readonly collisionRate: Stat<RateValue>;
  /** Mean cost and duration over the scored runs. */
  readonly usage: UsageValue;
}

/**
 * experimental_selectionMatrix's options.
 *
 * @public
 */
export type SelectionMatrixInput<S extends string = string> = {
  /** The plugin dir, installed whole on every run. */
  readonly plugin: string;
  /**
   * The prompts written for each skill, keyed by the skill as it fires on the
   * eval's harness: at least one skill, at least one prompt each.
   */
  readonly prompts: { readonly [K in S]: readonly string[] };
  /** The tools the agent may use; the harness's default when left out. */
  readonly tools?: readonly string[];
};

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
const Options = Schema.Struct({
  plugin: Schema.String,
  prompts: Schema.Record(
    Schema.String.check(Schema.makeFilter(notEvery)),
    Schema.Array(Prompt).check(Schema.isMinLength(1)),
  ).check(someRow, noRepeat),
  tools: Schema.optional(Schema.Array(Schema.String)),
});
type Parsed = Schema.Schema.Type<typeof Options>;
/**
 * The same schema for the report piece's key, so its data is parsed data; the
 * key holds the plugin as a marked directory (`experimental_keyDir`), hashed
 * by content.
 */
const KeyStandard = Schema.toStandardSchemaV1(
  Schema.Struct({
    ...Options.fields,
    plugin: Schema.Struct({ [KEY_DIR]: Schema.String }),
  }),
);
/** The scorer's key: the check it runs for each skill it is written for. */
const RowsStandard = Schema.toStandardSchemaV1(
  Schema.Struct({
    rows: Schema.Array(
      Schema.Struct({ kind: Schema.Literal("skill"), id: Schema.String }),
    ),
  }),
);

const decode = Schema.decodeUnknownSync(Options);
/** Parse every option from a copy, so nothing a part reads is the caller's object. */
function parseOptions(copy: unknown): Parsed {
  try {
    return decode(copy, { onExcessProperty: "error" });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new TypeError(`${WHO}: ${why.replace(/\n\s*/g, " ")}`, { cause: e });
  }
}

/** A deep copy of the caller's options; a value that is not plain data is refused. */
function plainCopy(raw: SelectionMatrixInput): SelectionMatrixInput {
  try {
    return structuredClone(raw);
  } catch (e) {
    throw new TypeError(
      `${WHO}: the options hold a value that is not plain data (a function, a class instance)`,
      { cause: e },
    );
  }
}

const rowsOf = (o: Parsed): readonly string[] => Object.keys(o.prompts);

/** The plugin's skills as they fire, once every row is one of them; else a refusal. */
function poolOf(o: Parsed, io: InputReader): readonly string[] {
  const pool = io.skillIds(o.plugin);
  const name = io.pluginName(o.plugin);
  const stray = rowsOf(o).find((id) => !pool.includes(id));
  if (stray !== undefined)
    throw new TypeError(
      `${WHO}: skill "${stray}" is not a skill of ${name}; name each skill as it fires on this harness, one of: ${pool.join(", ")}`,
    );
  if (pool.length < 2)
    throw new TypeError(
      `${WHO}: ${name} has ${String(pool.length)} skill: a selection matrix needs at least two, so one can take another's prompt`,
    );
  const bad = pool.map(notEvery).find((why) => why !== undefined);
  if (bad !== undefined) throw new TypeError(`${WHO}: ${bad}`);
  return pool;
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
  at: { readonly pool: readonly string[]; readonly fires: Fires },
  info: ReduceInput,
): Pick<SelectionMatrixReport, "recall" | "collision" | "matrix"> {
  const { pool, fires } = at;
  const share = (row: string, hit: Hit) =>
    shareOf(
      fires.where((c) => c.skill === row),
      hit,
      info,
    );
  const fired =
    (id: string): Hit =>
    (ids) =>
      ids.includes(id);
  return {
    recall: byRow(rowsOf(o), (row) => share(row, fired(row))),
    collision: byRow(rowsOf(o), (row) => share(row, sibling)),
    matrix: byRow(rowsOf(o), (row) =>
      byRow(pool, (col) => share(row, fired(col))),
    ),
  };
}

/** The report, which resolves the skills again: a replaced `cases` still meets it. */
const reportOf =
  (o: Parsed) =>
  (s: Fires, info: ReduceInput): SelectionMatrixReport => {
    const pool = poolOf(o, info.io);
    const fires = firesOf(s, info);
    return {
      skills: pool,
      ...rowsReport(o, { pool, fires }, info),
      collisionRate: shareOf(fires, sibling, info),
      usage: usage<SelectionCase>()(s, info),
    };
  };

/** The cases: each skill's prompts, in the order the options list them. */
const casesOf =
  (o: Parsed) =>
  (io: InputReader): readonly SelectionCase[] => {
    const pool = poolOf(o, io);
    return Object.entries(o.prompts).flatMap(([skill, prompts]) =>
      prompts.map((prompt): SelectionCase => ({ skill, prompt, pool })),
    );
  };

/** The run each case asks for: the whole plugin installed, its bodies stubbed. */
const taskOf =
  (o: Parsed) =>
  (c: SelectionCase): RunRequest => ({
    prompt: c.prompt,
    plugin: o.plugin,
    ...(o.tools === undefined ? {} : { tools: o.tools }),
    stubSkillBodies: true,
  });

/**
 * Measure which of a plugin's skills fire on the prompts written for each
 * one: a skill-by-skill matrix whose diagonal is recall and whose rest is
 * collision, one skill taking a sibling's prompt. Every option is parsed now:
 * no skill, an empty or blank prompt list, a prompt listed twice, or an
 * option it does not know is a `TypeError` here. The skills are resolved
 * against the eval's harness when `cases(io)` runs and again when the report
 * runs. Skill bodies are stubbed, so a run stops at selection.
 *
 * The parts carry `defaultModel: "sonnet"`: the eval's own `model`, written
 * before or after the spread, wins, and a harness that picks its own model
 * ignores it.
 *
 * @param o - the plugin, the prompts written for each skill (keyed by the
 *   skill as it fires), and the tools the agent may use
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
  const copy = plainCopy(raw);
  const o = parseOptions(copy);
  return {
    cases: casesOf(o),
    task: taskOf(o),
    score: firedIn(o),
    report: aggregator<readonly string[], SelectionMatrixReport, SelectionCase>(
      {
        id: "testbud:selectionMatrix",
        key: { ...copy, plugin: experimental_keyDir(copy.plugin) },
        schema: KeyStandard,
      },
      reportOf(o),
    ),
    defaultModel: DEFAULT_MODEL,
  };
}
/* eslint-enable no-redeclare */
