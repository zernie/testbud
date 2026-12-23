/**
 * THE EVAL: one object whose fields are the pieces (cases, trials, task,
 * score, report, assert), and its ONE parse.
 *
 * The parse runs at `defineEval` and again at the engine boundary for a
 * definition that skipped it (a JavaScript runner of its own): trials a whole
 * number >= 1, `missing` a share that can accept at least one lost run, each
 * piece a function, and no key the definition does not know. A piece's own
 * options are not here: each piece parsed its own when it was built.
 */
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import type { CannotTell, Scored } from "./cannot-tell.js";
import type { JudgeOptions, JudgeResult } from "../judge-result.js";
import type { Claims, GateView } from "./gate-types.js";
import type { SandboxOption } from "../confinement.js";
import { SandboxOptionSchema } from "../script-options.js";
import { withMeta, type ParsedMeta, type PieceMeta } from "./piece.js";
import type { RunRequest, Run } from "./run.js";
import type { Samples, InputReader, ReduceInput } from "./samples.js";
import { ownFields } from "../own-fields.js";
import { inertWhy, Share } from "./share.js";

/**
 * What a scorer gets beside the run.
 *
 * @public
 */
export interface ScoreContext<C> {
  readonly "~unconstructible": never;
  readonly case: C;
  readonly trial: number;
  /** The run left no evidence for this score. */
  cannotTell(why: string): CannotTell;
  /**
   * Grade `o.output` against `o.rubric` with a model, on the eval's harness:
   * placed as a run is but without the eval's `env.home` files, no tool
   * approved, its cost on the bill
   * (`judgeCostUsd`) and inside `maxCostUsd`. A judge with no verdict throws
   * `CannotTellError` (the run is lost, never scored 0); where no judge can run
   * it throws `JudgeUnavailableError` at the first call. `paid_judged` is the
   * scorer built on it.
   */
  judge(o: JudgeOptions): Promise<JudgeResult>;
}

/**
 * SCORER: one run → one value, or "cannot tell". `In` is the part of the run
 * it reads (a built-in reads `Pick<Run, "skills">`), so it fits any run that
 * has it.
 *
 * @public
 */
export type Scorer<V, C = unknown, In = Run> = ((
  run: In,
  ctx: ScoreContext<C>,
) => Scored<V> | Promise<Scored<V>>) & {
  readonly meta?: ParsedMeta;
};

/**
 * AGGREGATOR: every sample → the report.
 *
 * @public
 */
export type Aggregator<V, R, C = unknown> = ((
  samples: Samples<C, V>,
  info: ReduceInput,
) => R) & {
  readonly meta?: ParsedMeta;
};

/**
 * The eval lock's settings (`EvalDef.lock`).
 *
 * @public
 */
export interface EvalLockSettings {
  /** The environment variables the result depends on, by name; never a secret's. */
  readonly env?: readonly string[];
}

/**
 * The statement that lets `run.sh` run on the host (`EvalDef.unconfinedSh`).
 *
 * @public
 */
export interface UnconfinedSh {
  /** Why it is safe here, not blank. */
  readonly reason: string;
}

/**
 * The services each run's agent must reach (`EvalDef.experimental_services`).
 *
 * @experimental
 * @beta
 */
export interface EvalServices {
  /** Each service as `host:port`. */
  readonly endpoints: readonly string[];
}

/**
 * What an eval's throwaway HOME is seeded with (`home` of {@link EvalEnv}).
 *
 * @public
 */
export interface EvalHome {
  readonly kind: "files";
  /** Each file's text, by its path under HOME. */
  readonly files: { readonly [path: string]: string };
}

/**
 * The eval, as declared: every field `defineEval` takes in the six-concept
 * form. Read it to see what a description may hold; each field is a promise,
 * so the add-only gate compares this declaration like any other.
 *
 * @public
 */
export interface EvalDef<C, V, R> {
  /** Names the lock file. */
  readonly name?: string;
  /**
   * The eval lock's settings: `env` names each environment variable the
   * result depends on (a value read in `task` or `score`), so `--check` goes
   * stale when one changes. Never name a secret: a hash of a short value can
   * be guessed.
   */
  readonly lock?: EvalLockSettings;
  /**
   * The cases to run, built from the declared inputs `io` reads; each runs
   * `trials` times. Each case is plain data (the lock hashes it): one holding
   * anything else is refused by its path when the eval is planned.
   */
  readonly cases: (io: InputReader) => readonly C[];
  /** Repetitions per case: required, a whole number >= 1. */
  readonly trials: number;
  /** The model every run uses unless its request names one; wins over `defaultModel`. */
  readonly model?: string;
  /**
   * The model a battery prefers (`triggerRate` sets one): used where neither a
   * request nor `model` names one, and never on a harness that picks its own.
   * A separate key from `model`, so an author's `model` wins wherever it is
   * written, before or after the spread.
   */
  readonly defaultModel?: string;
  readonly effort?: string | number;
  /**
   * The permission mode every run starts in unless its request names one
   * (`RunRequest.permissionMode`). Refused beside a request whose `settings`
   * name another.
   */
  readonly permissionMode?: string;
  /** The run to make for one case: a request the harness executes as written. */
  readonly task: (c: C, io: InputReader) => RunRequest;
  readonly score: Scorer<V, C>;
  readonly report: Aggregator<V, R, C>;
  /** The gate: claims over the report's statistics, judged by the engine. */
  readonly assert?: (report: GateView<R>) => Claims;
  /**
   * The share of planned runs PER CASE that may leave no evidence before the
   * eval ends incomplete (exit 3). Default 0: any lost run makes it incomplete.
   * A run a stop never started (`maxCostUsd`, or a loss every later run would
   * meet, such as a rate limit) is never inside this share: it ends the eval
   * incomplete whatever the share is.
   */
  readonly missing?: number;
  /** Returns a reason to skip the whole eval (shown, never silent), or `undefined` to run it. */
  readonly skipIf?: () => string | undefined;
  readonly concurrency?: number;
  /**
   * The eval's spend cap in USD, over what every agent of every run spent,
   * subagents included: once reported cost reaches it, no further run
   * starts, and the eval ends incomplete.
   */
  readonly maxCostUsd?: number;
  /** Where each run's agent runs; see {@link EvalEnv}. */
  readonly env?: EvalEnv;
  /**
   * The runs' sandbox, as every runner spells it: `"auto"` (the default),
   * `"strict"`, `{ external: "<what isolates it>" }` or
   * `{ dangerouslyUnsandboxed: "<why>" }`.
   */
  readonly sandbox?: SandboxOption;
  /** Let `run.sh` run on the host where the trial has no sandbox. */
  readonly unconfinedSh?: UnconfinedSh;
  /**
   * The services each run's agent must reach: the session
   * `experimental_startServices` returned, or `{ endpoints: ["host:port"] }`.
   * Only `endpoints` is read. Declaring them widens nothing: the sandbox lets
   * a run reach only its model's hosts, so an eval whose runs would go in it
   * is refused before its first run, naming the opt-out, instead of scoring
   * every run as a skill that failed. It runs outside the sandbox
   * (`sandbox: { external }`, `{ dangerouslyUnsandboxed }`, or
   * `inherit: "all"`), in an environment you can throw away.
   *
   * @experimental
   */
  readonly experimental_services?: EvalServices;
}

/**
 * Where each run's agent runs. Default `{ kind: "local", inherit: "none" }`:
 * a throwaway HOME (seeded from `home`) and a scrubbed environment. `{ kind:
 * "local", inherit: "all", reason }` runs on your real HOME and environment
 * and prints the reason with the report.
 *
 * Open: a later minor release may add a kind (listed in the API's open
 * unions). The `~future` arm stands for it, and no value of it can be built.
 *
 * @public
 */
export type EvalEnv =
  | {
      readonly kind: "local";
      readonly inherit: "none";
      readonly home?: EvalHome;
    }
  | {
      readonly kind: "local";
      readonly inherit: "all";
      readonly reason: string;
    }
  | { readonly kind: "~future"; readonly "~unconstructible": never };

const shown = (x: unknown): string =>
  typeof x === "string" ? JSON.stringify(x) : String(x);

const fn = (what: string) =>
  Schema.Unknown.check(
    Schema.makeFilter((u) =>
      typeof u === "function"
        ? undefined
        : `${what} must be a function, got ${shown(u)}`,
    ),
  );

const Reason = Schema.String.check(
  Schema.makeFilter((x) =>
    x.trim().length > 0 ? undefined : "a reason must not be blank",
  ),
);

const flat = (s: string): string => s.replace(/\s+/g, " ");

/** A failed decode's reason on one line: the schema's own words and where. */
export const schemaWhy = (cause: Cause.Cause<unknown>): string => {
  const e = Cause.squash(cause);
  return flat(e instanceof Error ? e.message : String(e));
};

/**
 * `schema`, refused in `words` (the field, its spellings, the fix) followed
 * by the schema's own reason, so a refusal says how to write the value
 * rather than which union member it missed.
 */
const told = (schema: Schema.Decoder<unknown>, words: string) => {
  const decode = Schema.decodeUnknownExit(schema, {
    onExcessProperty: "error",
  });
  return Schema.Unknown.check(
    Schema.makeFilter((u) => {
      const r = decode(ownFields(u));
      return r._tag === "Success"
        ? undefined
        : `${words} (${schemaWhy(r.cause)})`;
    }),
  );
};

const NonBlank = (what: string) =>
  Schema.String.check(
    Schema.makeFilter((x) =>
      x.trim().length > 0 ? undefined : `${what} must not be blank`,
    ),
  );

/** The kit's `env`: local only, its two spellings. */
export const KitEnvSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("local"),
    inherit: Schema.Literal("none"),
    home: Schema.optional(
      Schema.Struct({
        kind: Schema.Literal("files"),
        files: Schema.Record(Schema.String, Schema.String),
      }),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("local"),
    inherit: Schema.Literal("all"),
    reason: NonBlank("env.reason"),
  }),
]);

const ENV_WORDS =
  'env must be { kind: "local", inherit: "none", home?: { kind: "files", files } } (a throwaway HOME, the default) ' +
  'or { kind: "local", inherit: "all", reason: "<why>" } (your real HOME and environment): an eval runs its agent locally; leave env out for the default';

const SANDBOX_WORDS =
  'sandbox must be "auto" (the default), "strict", { external: "<what isolates it>" } or { dangerouslyUnsandboxed: "<why>" }, each statement not blank';

/** `experimental_services` as it is read: its `endpoints`, each a `host:port`. */
const ServicesSchema = Schema.Struct({
  endpoints: Schema.Array(NonBlank("an endpoint")),
});

const SERVICES_WORDS =
  'experimental_services must be the session experimental_startServices returned, or { endpoints: ["host:port"] }';

/**
 * `experimental_services`, parsed by {@link ServicesSchema} with its other
 * fields ignored: a session also holds its handles and its teardown.
 */
const Services = Schema.Unknown.check(
  Schema.makeFilter((u) => {
    const r = Schema.decodeUnknownExit(ServicesSchema, {
      onExcessProperty: "ignore",
    })(u);
    return r._tag === "Success"
      ? undefined
      : `${SERVICES_WORDS} (${schemaWhy(r.cause)})`;
  }),
);

/**
 * The words of an environment variable's name that say it holds a secret.
 * A name is split on `_` and `-`, so `MONKEY_MODE` is not a `KEY`.
 */
const SECRET_WORDS: ReadonlySet<string> = new Set([
  "KEY",
  "KEYS",
  "APIKEY",
  "TOKEN",
  "TOKENS",
  "SECRET",
  "SECRETS",
  "PASSWORD",
  "PASSWD",
  "PASSPHRASE",
  "CREDENTIAL",
  "CREDENTIALS",
  "COOKIE",
  "PAT",
]);

/** Whether `name` reads as a secret's variable (`ANTHROPIC_API_KEY`, `GH_TOKEN`). */
export const looksSecret = (name: string): boolean =>
  name
    .toUpperCase()
    .split(/[_-]+/)
    .some((w) => SECRET_WORDS.has(w));

/** `lock.env`'s names: none that reads as a secret, whose short value a hash would give away. */
const LockEnvName = Schema.String.check(
  Schema.makeFilter((name) =>
    looksSecret(name)
      ? `lock.env names ${JSON.stringify(name)}, which reads as a secret: the lock stores a hash of its value, and a short value can be guessed from one. Name the variable the result depends on that is not a secret, or leave it out`
      : undefined,
  ),
);

const DefSchema = Schema.Struct({
  name: Schema.optional(Schema.String),
  lock: Schema.optional(
    Schema.Struct({ env: Schema.optional(Schema.Array(LockEnvName)) }),
  ),
  cases: fn("cases"),
  task: fn("task"),
  score: fn("score"),
  report: fn("report"),
  trials: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  missing: Schema.optional(Share),
  assert: Schema.optional(fn("assert")),
  model: Schema.optional(Schema.String),
  defaultModel: Schema.optional(Schema.String),
  effort: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
  permissionMode: Schema.optional(Schema.String),
  skipIf: Schema.optional(fn("skipIf")),
  concurrency: Schema.optional(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  maxCostUsd: Schema.optional(Schema.Finite.check(Schema.isGreaterThan(0))),
  env: Schema.optional(told(KitEnvSchema, ENV_WORDS)),
  sandbox: Schema.optional(told(SandboxOptionSchema, SANDBOX_WORDS)),
  unconfinedSh: Schema.optional(Schema.Struct({ reason: Reason })),
  experimental_services: Schema.optional(Services),
}).check(Schema.makeFilter((d) => inertWhy(d.missing ?? 0, d.trials)));

const PARSED = new WeakSet();

/** The definition's keys, the ones that tell the new form from the old. */
export const DEF_KEYS = ["cases", "task", "score", "report"] as const;

/** Whether `x` declares the six-concept form (`cases`, `task`, `score`, `report`). */
export const isKitDef = (x: unknown): boolean =>
  typeof x === "object" &&
  x !== null &&
  DEF_KEYS.some((k) => Object.hasOwn(x, k));

/** Parse `def` once; throws a TypeError naming what is wrong. */
export function parseDef(def: unknown): void {
  if (typeof def !== "object" || def === null)
    throw new TypeError(
      `defineEval takes the eval's definition, an object; got ${shown(def)}`,
    );
  if (PARSED.has(def)) return;
  // String keys only: a runner's brand on the definition is a symbol, not a field.
  const r = Schema.decodeUnknownExit(DefSchema, { onExcessProperty: "error" })(
    Object.fromEntries(Object.entries(def)),
  );
  if (r._tag === "Failure")
    throw new TypeError(`definition: ${schemaWhy(r.cause)}`);
  PARSED.add(def);
}

/**
 * Attach data to a scorer; its options are parsed now, when it is built.
 *
 * @public
 */
export const scorer = <V, C = unknown, In = Run>(
  meta: PieceMeta,
  f: (run: In, ctx: ScoreContext<C>) => Scored<V> | Promise<Scored<V>>,
): Scorer<V, C, In> => withMeta(meta, f);

/**
 * Attach data to an aggregator; its options are parsed now, when it is built.
 *
 * @public
 */
export const aggregator = <V, R, C = unknown>(
  meta: PieceMeta,
  f: (samples: Samples<C, V>, info: ReduceInput) => R,
): Aggregator<V, R, C> => withMeta(meta, f);
