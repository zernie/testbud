/**
 * A run's model, effort and settings as `codex exec` arguments: the one place
 * both the scripted-test driver and the eval runner get them from.
 *
 * - the model: `-m <model>`;
 * - the effort: `-c model_reasoning_effort="<effort>"`;
 * - the settings: one `-c <key>=<value>` per leaf, plus `--strict-config`,
 *   without which Codex 0.153 ignores a key it does not know and says nothing.
 *   A `-c` value stands above the project's own `config.toml`.
 *
 * WHY THE VALUES ARE WRITTEN HERE AND REFUSED WHEN THEY CANNOT BE: Codex reads
 * the text after `=` as TOML and, when it is not TOML, takes it as a plain
 * string without a word. So every value is written as the TOML it stands for,
 * and one TOML cannot hold (`null`, `NaN`) is refused by its path. Codex splits
 * the key on `.` and knows no quoting there, so a table with a key that is not
 * bare goes whole, as an inline table, under its parent. Measured on 0.153.0
 * and 0.180.0; `./run-args.test.ts` drives the real binary through it.
 *
 * Pure.
 */

type Settings = { readonly [key: string]: unknown };

/** Which of the two records a key was written in: above the project's config, or below it. */
type Layer = "settings" | "userSettings";

/** What a run names for Codex beyond its prompt. */
export interface CodexRunOptions {
  readonly model?: string;
  readonly effort?: string | number;
  /** `config.toml` keys, for this run alone. */
  readonly settings?: Settings;
}

/** A key that needs no quotes in TOML, so it can be part of a `-c` path. */
const BARE = /^[A-Za-z0-9_-]+$/;

const isRecord = (v: unknown): v is Settings =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The fields that are there: one written as `undefined` is absent. */
const fieldsOf = (table: Settings): readonly (readonly [string, unknown])[] =>
  Object.entries(table).filter(([, v]) => v !== undefined);

/** A TOML basic string: JSON's escapes, and U+007F, which only TOML escapes. */
function tomlString(text: string, path: string): string {
  if (/\p{Surrogate}/u.test(text))
    throw new TypeError(
      `settings.${path} holds half of a character (a lone surrogate), which TOML cannot write`,
    );
  return JSON.stringify(text).replaceAll("\u007f", "\\u007f");
}

/** A TOML number: an integer when it is one, since Codex tells the two apart. */
function tomlNumber(n: number, path: string): string {
  if (Number.isSafeInteger(n)) return String(n);
  if (!Number.isFinite(n) || Number.isInteger(n))
    throw new TypeError(
      `settings.${path} is ${String(n)}, which cannot be written as a number Codex reads: write it as a string if the key takes one`,
    );
  return String(n);
}

const tomlKey = (key: string, path: string): string =>
  BARE.test(key) ? key : tomlString(key, path);

const tomlTable = (table: Settings, path: string): string => {
  const fields = fieldsOf(table).map(([key, v]) =>
    [tomlKey(key, path), tomlValue(v, `${path}.${key}`)].join(" = "),
  );
  return `{${fields.join(", ")}}`;
};

const tomlArray = (items: readonly unknown[], path: string): string => {
  const values = items.map((v, i) => tomlValue(v, `${path}[${String(i)}]`));
  return `[${values.join(", ")}]`;
};

/** `value` as TOML; throws naming `path` when TOML has no such value. */
function tomlValue(value: unknown, path: string): string {
  if (Array.isArray(value)) return tomlArray(value, path);
  if (isRecord(value)) return tomlTable(value, path);
  switch (typeof value) {
    case "string":
      return tomlString(value, path);
    case "number":
      return tomlNumber(value, path);
    case "boolean":
      return String(value);
    default:
      throw new TypeError(
        `settings.${path} is ${value === null ? "null" : typeof value}, which config.toml cannot hold: leave the key out`,
      );
  }
}

/** Whether every key of a table can be part of a `-c` path. */
const splits = (value: unknown): value is Settings =>
  isRecord(value) &&
  fieldsOf(value).length > 0 &&
  fieldsOf(value).every(([key]) => BARE.test(key));

/** One `path=value` per leaf under `path`. */
const leavesOf = (value: unknown, path: string): readonly string[] =>
  splits(value)
    ? fieldsOf(value).flatMap(([key, v]) => leavesOf(v, `${path}.${key}`))
    : [`${path}=${tomlValue(value, path)}`];

/** The `-c` assignments of `settings`. */
function assignments(settings: Settings): readonly string[] {
  return fieldsOf(settings).flatMap(([key, value]) => {
    if (!BARE.test(key))
      throw new TypeError(
        `settings has the key ${JSON.stringify(key)}, which is not one config.toml key: write a nested key as a nested record`,
      );
    return leavesOf(value, key);
  });
}

/** Keys the run's own approvals and sandbox bypass makes Codex ignore. */
const BYPASSED = [
  "approval_policy",
  "sandbox_mode",
  "sandbox_workspace_write",
  "default_permissions",
] as const;

const EFFORT_KEY = "model_reasoning_effort";

/** Why `named` and the settings' own `key` cannot both hold. */
function twoAnswers(
  field: "model" | "effort",
  named: string | number | undefined,
  { settings }: CodexRunOptions,
): string | undefined {
  const key = field === "model" ? "model" : EFFORT_KEY;
  const other = settings?.[key];
  return named === undefined || other === undefined || other === named
    ? undefined
    : `the run names ${field} ${JSON.stringify(named)} and settings.${key} names ${JSON.stringify(other)}: keep one`;
}

/** Why the run's effort is none Codex takes. */
const effortWhy = (effort: CodexRunOptions["effort"]): string | undefined =>
  effort === undefined || (typeof effort === "string" && effort.trim() !== "")
    ? undefined
    : `effort ${JSON.stringify(effort)} is not one Codex takes: its reasoning effort is a word, such as "low" or "high"`;

/** The first of `keys` that `settings` sets. */
const setKey = (
  settings: Settings | undefined,
  keys: readonly string[],
): string | undefined => keys.find((k) => settings?.[k] !== undefined);

function bypassedWhy(
  settings: Settings | undefined,
  layer: Layer = "settings",
): string | undefined {
  const key = setKey(settings, BYPASSED);
  return key === undefined
    ? undefined
    : `${layer}.${key} would change nothing: testbud runs codex with its approvals and sandbox bypassed, so drop it`;
}

/** Why the settings cannot be written as arguments. */
function unwritableWhy({ settings }: CodexRunOptions): string | undefined {
  try {
    assignments(settings ?? {});
    return undefined;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** Why Codex cannot run with these as they are written, in one sentence. */
export const codexRunRefusal = (run: CodexRunOptions): string | undefined =>
  effortWhy(run.effort) ??
  twoAnswers("model", run.model, run) ??
  twoAnswers("effort", run.effort, run) ??
  bypassedWhy(run.settings) ??
  unwritableWhy(run);

/** The field `inner` of the table at `key`. */
function innerOf(
  settings: Settings | undefined,
  key: string,
  inner: string,
): unknown {
  const table = settings?.[key];
  return isRecord(table) ? table[inner] : undefined;
}

/** The first key testbud sets itself in a scripted test. */
function ownedKey(settings: Settings | undefined): string | undefined {
  const top = setKey(settings, ["model_provider", "projects"]);
  if (top !== undefined) return top;
  if (innerOf(settings, "model_providers", "mock") !== undefined)
    return "model_providers.mock";
  // `false` is what testbud sets, so it changes nothing to say it too.
  const plugins = innerOf(settings, "features", "plugins");
  return plugins === undefined || plugins === false
    ? undefined
    : "features.plugins";
}

/**
 * Why `settings` cannot be a scripted test's: it sets a key testbud sets
 * itself (the scripted model, the copy's trust), one the approvals bypass
 * makes idle, or, below the project's own, the model a flag names above it.
 */
export function codexTestRefusal(
  settings: Settings | undefined,
  layer: Layer,
): string | undefined {
  const key = ownedKey(settings);
  if (key !== undefined)
    return `${layer}.${key} is testbud's own in a scripted test, which runs on a scripted model in a trusted copy: drop it`;
  if (layer === "userSettings" && settings?.["model"] !== undefined)
    return "userSettings.model would change nothing: a scripted test names its model above the project's config, so put model in settings";
  return bypassedWhy(settings, layer);
}

/**
 * The `codex exec` arguments of a run's model, effort and settings; none for
 * what the run does not name. Throws the {@link codexRunRefusal}, if any.
 */
export function codexRunArgs(run: CodexRunOptions): readonly string[] {
  const why = codexRunRefusal(run);
  if (why !== undefined) throw new TypeError(`codex: ${why}`);
  const leaves = assignments(run.settings ?? {});
  return [
    ...(run.model === undefined ? [] : ["-m", run.model]),
    ...(run.effort === undefined
      ? []
      : ["-c", `${EFFORT_KEY}=${tomlString(String(run.effort), EFFORT_KEY)}`]),
    ...(leaves.length === 0 ? [] : ["--strict-config"]),
    ...leaves.flatMap((leaf) => ["-c", leaf]),
  ];
}
