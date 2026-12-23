/**
 * RUN DEFAULTS, PARSED AT THE ADAPTER BOUNDARY: an adapter's
 * `HarnessLiveDriver.runDefaults` is read once, when the run port over its
 * driver is built, into a {@link RunDefaults} every later reader trusts.
 *
 * WHY: the kit reads each field's `kind` (`./eval-kit/resolve.ts`), and a
 * third-party adapter written against the older shape (`{ model: "haiku",
 * tools: ["Read"], timeoutMs }`) compiled against nothing at run time: the
 * first eval died on `Cannot read properties of undefined (reading 'kind')`,
 * naming neither the adapter nor the field. This parse refuses that value
 * before any run, by the adapter's name, with the field that is wrong and the
 * shape to write instead.
 *
 * An absent `runDefaults` is not an error: it is {@link UNDECLARED_RUN_DEFAULTS}.
 * Fields this parse does not know are kept out of the value it returns.
 *
 * Pure.
 */
import * as Schema from "effect/Schema";

import { schemaWhy } from "./eval-kit/def.js";
import { UNDECLARED_RUN_DEFAULTS, type RunDefaults } from "./live-driver.js";

const Why = Schema.String.check(
  Schema.makeFilter((x) =>
    x.trim().length > 0 ? undefined : "a harness-picks `why` must not be blank",
  ),
);

/** A string that is not blank, or `what` is the refusal. */
const notBlank = (what: string) =>
  Schema.String.check(
    Schema.makeFilter((x) => (x.trim().length > 0 ? undefined : what)),
  );

const picks = Schema.Struct({
  kind: Schema.Literal("harness-picks"),
  why: Why,
});

/** A field the harness either takes from testbud or picks for itself. */
const PassedOrPicks = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("passed") }),
  picks,
]);

const RunDefaultsSchema = Schema.Struct({
  model: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("passed"), model: Schema.String }),
    picks,
  ]),
  tools: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("passed"),
      tools: Schema.Array(Schema.String),
    }),
    picks,
  ]),
  settings: PassedOrPicks,
  effort: Schema.optional(PassedOrPicks),
  plugin: Schema.optional(PassedOrPicks),
  experimental_interceptTools: Schema.optional(
    Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("settings-hook"),
        event: notBlank("an intercept `event` must not be blank"),
        hooksOff: Schema.Array(Schema.String),
      }),
      Schema.Struct({
        kind: Schema.Literal("refused"),
        why: notBlank("a refused `why` must not be blank"),
      }),
    ]),
  ),
  experimental_stubs: Schema.optional(
    Schema.Union([
      Schema.Struct({ kind: Schema.Literal("path-stubs") }),
      Schema.Struct({
        kind: Schema.Literal("refused"),
        why: notBlank("a refused `why` must not be blank"),
      }),
    ]),
  ),
  experimental_workspace: Schema.optional(
    Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("in-cwd"),
        laidPaths: Schema.Array(notBlank("a laid path must not be blank")),
      }),
      Schema.Struct({
        kind: Schema.Literal("refused"),
        why: notBlank("a refused `why` must not be blank"),
      }),
    ]),
  ),
  timeoutMs: Schema.Number.check(
    Schema.makeFilter((n) =>
      Number.isFinite(n) && n > 0
        ? undefined
        : "timeoutMs must be a positive number of milliseconds",
    ),
  ),
});

// The schema's value is a `RunDefaults`: a field added to one and not the
// other fails here, at compile time.
const fits = (d: typeof RunDefaultsSchema.Type): RunDefaults => d;

const decode = Schema.decodeUnknownExit(RunDefaultsSchema);

/** Any record, its three fields as they came: what the older-shape hints read. */
const Loose = Schema.Struct({
  model: Schema.optional(Schema.Unknown),
  tools: Schema.optional(Schema.Unknown),
  settings: Schema.optional(Schema.Unknown),
});

const decodeLoose = Schema.decodeUnknownExit(Loose);

/** The older shape, by the fields that hold it: what to write instead. */
function olderShapeHints(raw: unknown): readonly string[] {
  const r = decodeLoose(raw);
  if (r._tag !== "Success") return [];
  const { model, tools, settings } = r.value;
  return [
    ...(typeof model === "string"
      ? [
          `a bare model name is the older shape: write model: { kind: "passed", model: ${JSON.stringify(model)} }`,
        ]
      : []),
    ...(Array.isArray(tools)
      ? [
          'a plain tools list is the older shape: write tools: { kind: "passed", tools: [...] }',
        ]
      : []),
    ...(settings === undefined
      ? ['settings is required: write settings: { kind: "passed" }']
      : []),
  ];
}

/** Whether an adapter's run defaults can be read, and why not. */
export type RunDefaultsVerdict =
  | { readonly kind: "read"; readonly defaults: RunDefaults }
  | { readonly kind: "refused"; readonly why: string };

/** `raw`, the `harness` adapter's declared run defaults, read or refused. */
export function runDefaultsVerdict(
  harness: string,
  raw: unknown,
): RunDefaultsVerdict {
  if (raw === undefined)
    return { kind: "read", defaults: UNDECLARED_RUN_DEFAULTS };
  const r = decode(raw);
  if (r._tag === "Success") return { kind: "read", defaults: fits(r.value) };
  const fix = olderShapeHints(raw)
    .map((h) => `; ${h}`)
    .join("");
  return {
    kind: "refused",
    why: `the ${harness} adapter's runDefaults is not one testbud reads (${schemaWhy(r.cause)})${fix}`,
  };
}

/** `raw` read as run defaults; throws the refusal, naming the adapter. */
export function parsedRunDefaults(harness: string, raw: unknown): RunDefaults {
  const v = runDefaultsVerdict(harness, raw);
  if (v.kind === "refused") throw new Error(v.why);
  return v.defaults;
}
