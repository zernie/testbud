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

import { schemaWhy } from "./eval-kit/told.js";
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

/** How the harness spells its built-in tools; a stateful RegExp would skip names. */
const BuiltIn = Schema.Struct({
  name: Schema.instanceOf(RegExp).check(
    Schema.makeFilter((re) =>
      re.global || re.sticky
        ? "a builtIn `name` RegExp with a `g` or `y` flag keeps state between names: drop the flag"
        : undefined,
    ),
  ),
  why: notBlank("a builtIn `why` must not be blank"),
  reportedAs: Schema.Record(Schema.String, Schema.String),
});

/** The modes a harness starts in: `default` is one of them. */
const Modes = Schema.Struct({
  kind: Schema.Literal("passed"),
  default: Schema.String,
  reportedAs: Schema.Record(Schema.String, Schema.String),
  settingsKey: Schema.Array(notBlank("a settingsKey part must not be blank")),
}).check(
  Schema.makeFilter((m) => {
    if (!Object.hasOwn(m.reportedAs, m.default))
      return `the default permission mode ${JSON.stringify(m.default)} is missing from \`reportedAs\`, which lists every mode`;
    return m.settingsKey.length > 0
      ? undefined
      : "`settingsKey` must name the settings key that holds a permission mode";
  }),
);

const refused = Schema.Struct({
  kind: Schema.Literal("refused"),
  why: notBlank("a refused `why` must not be blank"),
});

const RunDefaultsSchema = Schema.Struct({
  model: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("passed"),
      model: Schema.optionalKey(notBlank("a default model must not be blank")),
      batteryModel: Schema.optionalKey(
        notBlank("a battery model must not be blank"),
      ),
    }),
    Schema.Struct({
      kind: Schema.Literal("named-only"),
      why: notBlank("a named-only `why` must not be blank"),
    }),
    picks,
  ]),
  tools: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("passed"), builtIn: BuiltIn }),
    picks,
  ]),
  allowedTools: Schema.optional(
    Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("passed"),
        tools: Schema.Array(Schema.String),
      }),
      picks,
    ]),
  ),
  permissionMode: Schema.optional(Schema.Union([Modes, picks])),
  settings: PassedOrPicks,
  effort: Schema.optional(PassedOrPicks),
  plugin: Schema.optional(PassedOrPicks),
  experimental_interceptTools: Schema.optional(
    Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("settings-hook"),
        event: notBlank("an intercept `event` must not be blank"),
        hooksOn: Schema.Record(Schema.String, Schema.Unknown),
      }),
      refused,
    ]),
  ),
  experimental_stubs: Schema.optional(
    Schema.Union([
      Schema.Struct({ kind: Schema.Literal("path-stubs") }),
      refused,
    ]),
  ),
  experimental_workspace: Schema.optional(
    Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("in-cwd"),
        laidPaths: Schema.Array(notBlank("a laid path must not be blank")),
      }),
      refused,
    ]),
  ),
  experimental_home: Schema.optional(
    Schema.Union([Schema.Struct({ kind: Schema.Literal("seeded") }), refused]),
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

/** Any record, the fields the hints read as they came: what the older-shape hints read. */
const Loose = Schema.Struct({
  model: Schema.optional(Schema.Unknown),
  tools: Schema.optional(Schema.Unknown),
  settings: Schema.optional(Schema.Unknown),
  experimental_interceptTools: Schema.optional(Schema.Unknown),
});

const decodeLoose = Schema.decodeUnknownExit(Loose);

/** The tools default before what exists and what is approved were two fields. */
const isOldToolsDefault = Schema.is(
  Schema.Struct({
    kind: Schema.Literal("passed"),
    tools: Schema.Array(Schema.String),
  }),
);
/** The deny hook's defaults before the layout said what switches hooks off. */
const isOldIntercept = Schema.is(
  Schema.Struct({ hooksOff: Schema.Array(Schema.String) }),
);
const HOOKS_OFF_MOVED =
  "hooksOff is the older shape: hooksOn holds the settings that switch hooks on, such as { disableHooks: false }, and the layout's experimental_hookSwitches says which settings switch them off";

const TOOLS_MOVED =
  'a tools list is the older shape: the tools a run approves are now allowedTools: { kind: "passed", tools: [...] }, and tools says which built-in tools a request may name: tools: { kind: "passed", builtIn: { name, why, reportedAs } }';

/** The older shape, by the fields that hold it: what to write instead. */
function olderShapeHints(raw: unknown): readonly string[] {
  const r = decodeLoose(raw);
  if (r._tag !== "Success") return [];
  const { model, tools, settings, experimental_interceptTools } = r.value;
  return [
    ...(typeof model === "string"
      ? [
          `a bare model name is the older shape: write model: { kind: "passed", model: ${JSON.stringify(model)} }`,
        ]
      : []),
    ...(Array.isArray(tools) || isOldToolsDefault(tools) ? [TOOLS_MOVED] : []),
    ...(settings === undefined
      ? ['settings is required: write settings: { kind: "passed" }']
      : []),
    ...(isOldIntercept(experimental_interceptTools) ? [HOOKS_OFF_MOVED] : []),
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
