/**
 * THE HARNESS VALUE: which agent CLI runs, and with which of its own options.
 * An adapter's function makes one (`harnessOf(adapter, definition)`), and a
 * runner reads it back with {@link harnessParts}.
 *
 * ONE WORD, ONE MEANING. The options several harnesses have
 * ({@link SharedHarnessOptions}) are read HERE, by one reader each. An adapter
 * offers a word by declaring its own vocabulary for it (which tool names,
 * which modes) and cannot give it another meaning; it reads only the options
 * that are its alone. No adapter starts from another's list.
 *
 * WHAT IS CHECKED WHEN: each option by its reader, then all of them together
 * (`refusal`), both when the value is made, so a wrong one fails on its own
 * line. `refusal` answers again once the run is known: a level, a model or an
 * effort may be what the options cannot stand beside.
 *
 * THE MARK is a registered symbol, so a value made by a CommonJS file's copy
 * of testbud, or a second installed copy, is known here too. Two values are on
 * one harness when their NAMES are equal: the adapter objects of two copies
 * are not the same object. The mark is enumerable and so are the options under
 * it, so an equality assertion tells two configurations apart.
 *
 * Pure.
 */
import { frozenCopy, isPlain } from "./eval-kit/piece.js";
import { modeWhy } from "./eval-kit/request-mode.js";
import { seal, type Unsealed } from "./future.js";
import type { TestableAdapter } from "./harness-test-spec.js";
import type {
  BuiltInToolNames,
  RunPermissionModeDefault,
} from "./live-driver.js";
import { ownFields } from "./own-fields.js";

/**
 * An agent CLI with its own options, already checked. An adapter's function
 * makes one: `claudeCode({ ... })` from `testbud/harness/claude-code`,
 * `codex({ ... })` from `testbud/harness/codex`, or a third-party adapter's
 * own. It cannot be written by hand.
 *
 * @public
 */
export interface Harness {
  /** The adapter's name, such as `"codex"`: two values with one name run on one harness. */
  readonly name: string;
  readonly "~unconstructible": never;
}

/**
 * The options several harnesses have, each with the one meaning it has
 * wherever an adapter offers it. An adapter's options interface picks the
 * words its CLI really has and adds its own beside them:
 *
 * ```ts
 * interface AcmeOptions extends Pick<SharedHarnessOptions, "settings"> {
 *   readonly tone?: "short" | "long";
 * }
 * ```
 *
 * New words may be added in a minor release: always `Pick`, never extend the
 * whole interface.
 *
 * @public
 */
export interface SharedHarnessOptions<
  Tool extends string = string,
  Mode extends string = string,
> {
  /**
   * The built-in tools that EXIST in the run, by name: the agent is offered no
   * other. Absent: every tool the harness has; `[]`: none. An MCP tool is not
   * a built-in one and is not listed here.
   */
  readonly tools?: readonly Tool[];
  /**
   * The calls that run without asking: a tool's name, or a permission rule in
   * the harness's own words. It never limits which tools exist. Absent: the
   * harness's default list; `[]`: none.
   */
  readonly allowedTools?: readonly string[];
  /** The permission mode the run STARTS in, one of the harness's own. */
  readonly permissionMode?: Mode;
  /** Settings for this run alone, ABOVE the project's own, in the harness's own format. */
  readonly settings?: { readonly [key: string]: unknown };
  /**
   * Settings BELOW the project's own, in the harness's own format: what a
   * user's machine would have. Written into the run's throwaway home.
   */
  readonly userSettings?: { readonly [key: string]: unknown };
  /** The path of an output style file to switch on for the run. */
  readonly outputStyle?: string;
}

/**
 * The permission modes an adapter offers as `permissionMode`: the `passed`
 * arm of its live driver's `runDefaults.permissionMode`, which lists every
 * mode the options type names.
 *
 * @public
 */
export type OfferedModes<Mode extends string = string> = Extract<
  RunPermissionModeDefault,
  { readonly kind: "passed" }
> & { readonly reportedAs: { readonly [M in Mode]: string } };

/**
 * What an adapter declares for each of its options `O`. A shared word takes
 * its vocabulary: `tools` the built-in tool names, `permissionMode` the modes,
 * and every other one `true`. An option of the adapter's own takes a function
 * that returns the value it read, or throws a sentence such as
 * `must be "short" or "long"`.
 *
 * @public
 */
export type HarnessOptionReaders<O extends object> = {
  readonly [K in keyof O]-?: K extends keyof SharedHarnessOptions
    ? O[K] extends SharedHarnessOptions[K]
      ? K extends "tools"
        ? BuiltInToolNames
        : K extends "permissionMode"
          ? OfferedModes<Extract<O[K], string>>
          : true
      : never
    : (value: unknown) => Exclude<O[K], undefined>;
};

/**
 * Which kind of run a harness value starts: a scripted `"test"`, or an
 * `"eval"` on a real model. A minor release may add a kind, which
 * `"~future"` stands for: compare with the kinds you know, and let the rest run.
 *
 * @public
 */
export type RunLevel =
  | "test"
  | "eval"
  | ("~future" & { readonly "~unconstructible": never });

/**
 * What is known of the run a harness value is about to start, for
 * {@link HarnessDefinition.refuse}. Every field is absent while the value is
 * being made.
 *
 * @public
 */
export interface HarnessRun {
  /** Which kind of run. */
  readonly level?: RunLevel;
  /** The model the run names. */
  readonly model?: string;
  /** The reasoning effort the run names. */
  readonly effort?: string | number;
  readonly "~unconstructible": never;
}

/**
 * An adapter's options, for `harnessOf`.
 *
 * @public
 */
export interface HarnessDefinition<O extends object> {
  /** Every option the harness takes; one that is not here is refused by name. */
  readonly options: HarnessOptionReaders<O>;
  /**
   * Why these options cannot stand together, or beside what `run` says, in one
   * sentence; `undefined` when they can. Asked when the value is made, and
   * again before a run. Two different permission modes in `permissionMode` and
   * `settings` are refused already.
   */
  readonly refuse?: (options: O, run: HarnessRun) => string | undefined;
}

/** What is known of a run, as testbud writes it for {@link HarnessParts.refusal}. */
export type RunKnown = Unsealed<HarnessRun>;

type Options = Readonly<Record<string, unknown>>;

/** What a harness value holds: the runners' side of it, never public. */
export interface HarnessParts {
  readonly adapter: TestableAdapter;
  /** The options that were given, frozen; one written as `undefined` is not here. */
  readonly options: Options;
  /** The names of every option the harness takes. */
  readonly offers: readonly string[];
  /** Why the options cannot stand together, or beside `run`, led by the harness's name. */
  readonly refusal: (run: RunKnown) => string | undefined;
  /** The same harness with `more` over its options, read and refused as a new value's are. */
  readonly with: (more: Options) => Harness;
}

/** Registered, so every copy of testbud reads it. */
const HARNESS: unique symbol = Symbol.for("testbud.harness");

/**
 * The value itself. A class, not a record: `frozenCopy` and the lock's encoder
 * copy or hash plain records only, so neither can keep a harness without its
 * options.
 */
class HarnessValue {
  readonly name: string;
  readonly [HARNESS]: HarnessParts;
  constructor(parts: HarnessParts) {
    this.name = parts.adapter.name;
    this[HARNESS] = parts;
    Object.freeze(this);
  }
}

/** A reader of one option: the value it read, or a throw saying what was expected. */
type Reader = (value: unknown) => unknown;

const isText = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "";

const isTextList = (v: unknown): v is readonly string[] =>
  Array.isArray(v) && v.every(isText);

/** A plain record: a Map or a class instance has fields no settings file holds. */
const isRecord = (v: unknown): v is Options =>
  typeof v === "object" && v !== null && isPlain(v);

/** A reader that takes what `is` accepts and says `what` it wanted otherwise. */
const taking =
  (is: (v: unknown) => boolean, what: string): Reader =>
  (value) => {
    if (is(value)) return value;
    throw new TypeError(`must be ${what}`);
  };

/** The reader of `tools`: a list, then each name against the harness's own spelling. */
const toolNames =
  ({ name, why }: BuiltInToolNames): Reader =>
  (value) => {
    if (!isTextList(value))
      throw new TypeError("must be a list of built-in tool names");
    const other = value.find((tool) => !name.test(tool));
    if (other === undefined) return value;
    throw new TypeError(
      `lists ${JSON.stringify(other)}, which is not the name of a built-in tool: ${why}`,
    );
  };

const record = taking(isRecord, "a record of the harness's own settings");

/**
 * The vocabularies of one definition, as an adapter in JavaScript may have
 * written them: only the fields read below are looked at.
 */
interface Declared {
  readonly tools?: BuiltInToolNames;
  readonly permissionMode?: OfferedModes;
}

/** An option's reader, made from what the adapter declared; none when it declared something else. */
type ReaderFor = (declared: unknown, all: Declared) => Reader | undefined;

/** A word its adapter only has to offer, with `true`. */
const offered =
  (reader: Reader): ReaderFor =>
  (declared) =>
    declared === true ? reader : undefined;

const SHARED: { readonly [Word in keyof SharedHarnessOptions]-?: ReaderFor } = {
  tools: (_, { tools }) =>
    tools?.name instanceof RegExp ? toolNames(tools) : undefined,
  // Whether the harness has the mode is asked of all the options together
  // (`modeWhy`), where the settings may name another.
  permissionMode: (_, { permissionMode }) =>
    isRecord(permissionMode?.reportedAs) ? (v) => v : undefined,
  allowedTools: offered(
    taking(isTextList, "a list of tool names or permission rules"),
  ),
  settings: offered(record),
  userSettings: offered(record),
  outputStyle: offered(taking(isText, "the path of an output style file")),
};
const SHARED_WORDS: ReadonlyMap<string, ReaderFor> = new Map(
  Object.entries(SHARED),
);

const isFunction = (x: unknown): x is Reader => typeof x === "function";
const ownReader: ReaderFor = (declared) =>
  isFunction(declared) ? declared : undefined;

/** The reader of `option`, or a throw naming what its adapter must declare. */
function readerOf(option: string, declared: unknown, all: Declared): Reader {
  const reader = (SHARED_WORDS.get(option) ?? ownReader)(declared, all);
  if (reader !== undefined) return reader;
  throw new TypeError(
    `harnessOf: option ${JSON.stringify(option)} is declared as ${typeof declared}: tools takes its tool names, permissionMode its modes, every other shared option true, and an option of the adapter's own takes a function that reads it`,
  );
}

const said = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/** The options `raw` gives, each read; throws the first that is wrong, by its name. */
function readOptions(
  harness: string,
  readers: ReadonlyMap<string, Reader>,
  raw: unknown,
): Options {
  if (raw !== undefined && !isRecord(raw))
    throw new TypeError(`${harness}: its options must be one object`);
  const given = Object.entries(ownFields(raw ?? {})).filter(
    ([, value]) => value !== undefined,
  );
  const read = ([option, value]: readonly [string, unknown]) => {
    const reader = readers.get(option);
    if (reader === undefined)
      throw new TypeError(
        `${harness} has no option ${JSON.stringify(option)}; it takes ${[...readers.keys()].join(", ") || "none"}`,
      );
    try {
      return [option, frozenCopy(reader(value))] as const;
    } catch (e) {
      throw new TypeError(`${harness}: ${option} ${said(e)}`, { cause: e });
    }
  };
  return Object.freeze(Object.fromEntries(given.map(read)));
}

/**
 * One value's parts. Only the options are an own enumerable field: they are
 * what an equality assertion compares and a failure prints, and the adapter
 * and the closure behind `refusal` are neither.
 */
class Parts implements HarnessParts {
  readonly options: Options;
  readonly #rest: Omit<HarnessParts, "options">;
  constructor({ options, ...rest }: HarnessParts) {
    this.options = options;
    this.#rest = rest;
    Object.freeze(this);
  }
  get adapter(): TestableAdapter {
    return this.#rest.adapter;
  }
  get offers(): readonly string[] {
    return this.#rest.offers;
  }
  get refusal(): HarnessParts["refusal"] {
    return this.#rest.refusal;
  }
  get with(): HarnessParts["with"] {
    return this.#rest.with;
  }
}

/** What an adapter's function holds between calls. */
interface Offer<O extends object> {
  readonly adapter: TestableAdapter;
  readonly definition: HarnessDefinition<O>;
  readonly readers: ReadonlyMap<string, Reader>;
}

/** The parts of a value, its options read. */
function partsOf<O extends object>(
  { adapter, definition, readers }: Offer<O>,
  raw: unknown,
): HarnessParts {
  const { name } = adapter;
  const options = readOptions(name, readers, raw);
  const { refuse } = definition;
  const { permissionMode }: Declared = definition.options;
  const refusal = (run: RunKnown): string | undefined => {
    const why =
      modeWhy(options, permissionMode, name) ??
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- each value came out of the reader `HarnessOptionReaders<O>` ties to its type
      refuse?.(options as O, seal<HarnessRun>(run));
    return why === undefined ? undefined : `${name}: ${why}`;
  };
  return new Parts({
    adapter,
    options,
    offers: [...readers.keys()],
    refusal,
    with: (more) =>
      valueOf({ adapter, definition, readers }, { ...options, ...more }),
  });
}

/** The value `raw` makes; throws when its options cannot stand together. */
function valueOf<O extends object>(offer: Offer<O>, raw: unknown): Harness {
  const parts = partsOf(offer, raw);
  const why = parts.refusal({});
  if (why !== undefined) throw new TypeError(why);
  return seal<Harness>(new HarnessValue(parts));
}

/* eslint-disable no-redeclare -- TypeScript function overloads (the base no-redeclare rule flags every signature) */
/**
 * The function a user calls to choose `adapter` as the harness of a run, with
 * the options `definition` lists. testbud's own `claudeCode` and `codex` are
 * made with it.
 *
 * ```ts
 * export const acme: (options?: AcmeOptions) => Harness =
 *   harnessOf<AcmeOptions>(acmeAdapter, {
 *     options: { settings: true, tone: readTone },
 *   });
 * ```
 *
 * The function throws one line for an option the harness does not have, a
 * value it cannot take, or options that cannot stand together. An option
 * written as `undefined` is one that is not written. Without a `definition`
 * the harness has no option of its own.
 *
 * @param adapter - the harness the value runs on
 *
 * @public
 */
export function harnessOf(adapter: TestableAdapter): () => Harness;
/**
 * The same, for a harness with options of its own.
 *
 * @param adapter - the harness the value runs on
 * @param definition - every option the harness takes, and what cannot stand together
 *
 * @public
 */
export function harnessOf<O extends object>(
  adapter: TestableAdapter,
  definition: HarnessDefinition<O>,
): (options?: O) => Harness;
export function harnessOf<O extends object>(
  adapter: TestableAdapter,
  definition?: HarnessDefinition<O>,
): (options?: O) => Harness {
  const known: HarnessDefinition<O> = definition ?? {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- no definition is a definition with no option: an empty record has every key of an `O` that has none
    options: {} as HarnessOptionReaders<O>,
  };
  const readers: ReadonlyMap<string, Reader> = new Map(
    Object.entries(known.options).map(([option, declared]) => [
      option,
      readerOf(option, declared, known.options),
    ]),
  );
  const offer = { adapter, definition: known, readers };
  return (options) => valueOf(offer, options);
}

/* eslint-enable no-redeclare */

/** The parts under the mark, unless the name beside them was rewritten. */
function marked(value: unknown): HarnessParts | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { name, [HARNESS]: parts }: Partial<HarnessValue> = value;
  return parts?.adapter.name === name ? parts : undefined;
}

/** Why a value is no harness, after the words for where it stands. */
export const NOT_MADE =
  "must be made by an adapter's own function, such as the one testbud/harness/<name> exports, not written by hand and not the adapter itself";

/** Whether an adapter's function made `value`. */
export const isHarness = (value: unknown): boolean =>
  marked(value) !== undefined;

/**
 * What the harness value at `where` holds; throws unless an adapter's function
 * made it. The one door from the public value to its adapter and options.
 */
export function harnessParts(value: unknown, where = "harness"): HarnessParts {
  const parts = marked(value);
  if (parts !== undefined) return parts;
  throw new TypeError(`${where} ${NOT_MADE}`);
}
