/**
 * The spec of one harness-test run: the shared {@link Setup} words, the
 * scripted turns and the prompt.
 *
 * One spec type for every harness. What a harness can load or serve is its
 * adapter's `harnessTest` record, and {@link parseHarnessTestSpec} refuses a
 * spec that asks for more before the agent starts: the harness value a run
 * takes is opaque, so no type can say it at the call.
 *
 * What only one harness has (its tools, its settings) is an option of the
 * harness value, not a field here; the old fields are refused by name.
 *
 * Pure.
 */
import * as R from "remeda";
import * as Result from "effect/Result";

import type { HarnessAdapter, HarnessTestCaps } from "./adapter.js";
import {
  allRead,
  fieldsOf,
  issuesOf,
  readSetup,
  SETUP_FIELDS,
  type Read,
  type Setup,
  type SetupIssueKind,
} from "./run-setup.js";

/**
 * An adapter that can drive a harness test.
 *
 * @public
 */
export type TestableAdapter = Extract<
  HarnessAdapter,
  { readonly harnessTesting: true }
>;

/**
 * A scripted text turn.
 *
 * @public
 */
export interface TextTurn {
  readonly text: string;
  readonly tool?: never;
  readonly input?: never;
}

/**
 * A scripted tool-call turn.
 *
 * @public
 */
export interface ToolTurn {
  readonly tool: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly text?: never;
}

/**
 * One harness-test run. The harness and its options are `runHarnessTest`'s
 * first argument; everything here means the same on every harness.
 *
 * @public
 */
export interface HarnessTestSpec extends Setup {
  /** The scripted model turns the agent will take. */
  readonly model: readonly (TextTurn | ToolTurn)[];
  /** The user prompt. Default: "go". */
  readonly prompt?: string;
}

const optionOfHarness = (key: string): readonly [string, string] => [
  key,
  `${key} is an option of the harness: give it to the function that makes the first argument, as in runHarnessTest(<harness>({ ${key}: … }), { … })`,
];

const gone = (key: string, line: string): readonly [string, string] => [
  key,
  `${key} is gone: ${line}`,
];

const FIRST_ARGUMENT =
  "the harness is the first argument: runHarnessTest(<harness>(), { … })";

/**
 * Keys an older spec used, or an eval's request uses, each with the line that
 * says where it goes. A spec held in a variable escapes TypeScript's
 * excess-property check, so the parser names the place instead of dropping the
 * key.
 */
export const RETIRED_SPEC_KEYS: ReadonlyMap<string, string> = new Map([
  gone(
    "plugin",
    'the repo as it ships is `project: { dir: "." }`; a plugin alone is `extensions: [{ kind: "plugin", dir }]`',
  ),
  gone("pluginDir", 'use `extensions: [{ kind: "plugin", dir }]`'),
  gone("skillsDir", 'use `extensions: [{ kind: "skills", dir }]`'),
  gone("files", "use `project: { files }`, or `project: { dir, overlay }`"),
  gone("cwd", "the agent starts in the project copy; there is no cwd"),
  gone(
    "home",
    "HOME is always a throwaway beside the copy; user-level settings go in the harness's `userSettings`",
  ),
  gone("transcript", "the stream is always captured; drop transcript"),
  ["harness", FIRST_ARGUMENT],
  ["adapter", FIRST_ARGUMENT],
  ...[
    "tools",
    "allowedTools",
    "permissionMode",
    "settings",
    "userSettings",
    "outputStyle",
  ].map(optionOfHarness),
]);

/**
 * Why a spec was refused at the boundary: a stable code a caller (and a test)
 * reads, beside the message a human reads.
 */
export type SpecRefusalKind =
  | SetupIssueKind
  | "retired-key"
  | "tools-not-supported"
  | "tool-turn-not-supported";

/** One reason a spec was refused at the boundary. */
export interface SpecIssue {
  readonly kind: SpecRefusalKind;
  readonly path: string;
  readonly message: string;
}

type SpecRead<T> = Read<T, SpecIssue>;

const refused = (kind: SpecRefusalKind, path: string, message: string) =>
  Result.fail<readonly SpecIssue[]>([{ kind, path, message }]);

/** The retired keys among `fields`, each a named refusal. */
const retiredKeys = (
  fields: Readonly<Record<string, unknown>>,
): readonly SpecIssue[] =>
  Object.keys(fields).flatMap((key) => {
    const message = RETIRED_SPEC_KEYS.get(key);
    return message === undefined
      ? []
      : [{ kind: "retired-key" as const, path: key, message }];
  });

const SPEC_FIELDS: readonly string[] = [...SETUP_FIELDS, "model", "prompt"];

/** The keys that are no field of a spec. */
const unknownKeys = (
  fields: Readonly<Record<string, unknown>>,
): readonly SpecIssue[] =>
  Object.keys(fields)
    .filter((key) => !SPEC_FIELDS.includes(key))
    .map((key) => ({
      kind: "invalid",
      path: key,
      message: `is not a field of a harness test; it takes ${SPEC_FIELDS.join(", ")}`,
    }));

const TURN =
  "is one scripted turn: { text } or { tool, input }, with input a record";

/** The turn `t` holds, or undefined when it is neither shape. */
function turnOf(
  t: Readonly<Record<string, unknown>>,
): TextTurn | ToolTurn | undefined {
  const { text, tool, input } = t;
  const only = (n: number): boolean => Object.keys(t).length === n;
  if (typeof text === "string") return only(1) ? { text } : undefined;
  if (typeof tool !== "string" || !R.isPlainObject(input)) return undefined;
  return only(2) ? { tool, input } : undefined;
}

function readTurn(
  raw: unknown,
  path: string,
  { caps, harness }: SpecReader,
): SpecRead<TextTurn | ToolTurn> {
  const turn = turnOf(fieldsOf(raw) ?? {});
  if (turn === undefined) return refused("invalid", path, TURN);
  if (turn.tool !== undefined && !caps.scriptedToolCalls)
    return refused(
      "tool-turn-not-supported",
      path,
      `${harness}'s mock serves text turns only, and would drop a scripted tool call silently`,
    );
  return Result.succeed(turn);
}

function readModel(
  raw: unknown,
  reader: SpecReader,
): SpecRead<HarnessTestSpec["model"]> {
  if (!Array.isArray(raw))
    return refused("invalid", "model", "is the list of scripted turns");
  return allRead(
    raw.map((t: unknown, n) => readTurn(t, `model.${String(n)}`, reader)),
  );
}

const readPrompt = (raw: unknown): SpecRead<{ readonly prompt?: string }> => {
  if (raw === undefined) return Result.succeed({});
  return typeof raw === "string"
    ? Result.succeed({ prompt: raw })
    : refused("invalid", "prompt", "is the text of the user's prompt");
};

/** What a spec is read against. */
interface SpecReader {
  readonly caps: HarnessTestCaps;
  /** The adapter's name, for the sentences. */
  readonly harness: string;
}

/** The spec its `fields` make, or every issue in them. */
function readFields(
  fields: Readonly<Record<string, unknown>>,
  reader: SpecReader,
): SpecRead<HarnessTestSpec> {
  const { extensionKinds } = reader.caps;
  const setup = readSetup(fields, { harness: reader.harness, extensionKinds });
  const model = readModel(fields["model"], reader);
  const prompt = readPrompt(fields["prompt"]);
  const issues = [
    ...issuesOf(setup),
    ...issuesOf(model),
    ...issuesOf(prompt),
    ...unknownKeys(fields),
  ];
  return issues.length > 0
    ? Result.fail(issues)
    : Result.map(
        Result.all({ setup, model, prompt }),
        (read): HarnessTestSpec => ({
          ...read.setup,
          ...read.prompt,
          model: read.model,
        }),
      );
}

/**
 * Parse `given` against `caps`: the typed spec, or every issue found. The
 * boundary of `runHarnessTest`. Only the spec's own fields are read, so a
 * `sandbox` a prototype carries is never the spec's choice, and a field
 * written as `undefined` is one that is not written.
 */
export function parseHarnessTestSpec(
  caps: HarnessTestCaps,
  harness: string,
  given: unknown,
  // eslint-disable-next-line functional/prefer-immutable-types -- effect/Result is a library class instance; its shape is not ours to freeze.
): Result.Result<HarnessTestSpec, readonly SpecIssue[]> {
  const fields = fieldsOf(given);
  if (fields === undefined)
    return refused("invalid", "", "a harness test's spec is one object");
  const retired = retiredKeys(fields);
  return retired.length > 0
    ? Result.fail(retired)
    : readFields(fields, { caps, harness });
}

/**
 * Why a harness's own `tools` cannot limit this run, as a spec issue: its
 * record says a scripted run has no tool selection.
 */
export function toolsIssues(
  caps: HarnessTestCaps,
  harness: string,
  options: Readonly<Record<string, unknown>>,
): readonly SpecIssue[] {
  if (options["tools"] === undefined || caps.toolSelection) return [];
  return [
    {
      kind: "tools-not-supported",
      path: "tools",
      message: `${harness} has no per-run tool selection, so a list that withheld nothing would let a test pass over a run where nothing was withheld`,
    },
  ];
}
