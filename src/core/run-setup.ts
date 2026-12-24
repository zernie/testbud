/**
 * THE SETUP OF A RUN: the words a scripted harness test and a real-model eval
 * share, each with one meaning in both. The project the agent works in, the
 * extensions beside it, how long it may take, and whether it is sandboxed.
 * What only one harness has (its tools, its settings) is an option of the
 * harness value (`./harness-value.ts`), never a word here.
 *
 * {@link readSetup} parses them once, at a runner's door. It says every
 * problem at once, and each carries a stable kind beside its sentence.
 *
 * Pure.
 */
import * as Result from "effect/Result";
import * as R from "remeda";

import type { SandboxOption } from "./confinement.js";
import { ownFields } from "./own-fields.js";
import { projectSchema, relPath, type Project } from "./project.js";
import { sandboxOptionProblem } from "./script-options.js";

/**
 * What an extension is.
 *
 * - `"plugin"`: a directory in the harness's own plugin format.
 * - `"skills"`: a directory of loose skills, one `<name>/SKILL.md` each.
 * - `"<vendor>:<kind>"`: a kind only a third-party adapter knows.
 *
 * An adapter lists the kinds it loads in `harnessTest.extensionKinds`; a run
 * that names another is refused.
 *
 * @public
 */
export type ExtensionKind = "plugin" | "skills" | `${string}:${string}`;

/**
 * Something loaded for one run beside the project. The directory is
 * snapshotted the same way a `{ dir }` project is, never loaded in place.
 *
 * @public
 */
export interface Extension {
  /** What the directory holds, and so how the harness loads it. */
  readonly kind: ExtensionKind;
  /** The directory, resolved against the caller's cwd. */
  readonly dir: string;
  /** Ignored paths of the extension's own work tree to carry, as in `DirProject`. */
  readonly includeIgnored?: readonly string[];
}

/**
 * The setup every kind of run takes, in the same words.
 *
 * @public
 */
export interface Setup {
  /**
   * The one project the agent runs in: `{ dir }` (a copy of a work tree) or
   * `{ files }`. Absent: an empty directory.
   */
  readonly project?: Project;
  /** Extensions loaded for this run beside the project, each snapshotted. */
  readonly extensions?: readonly Extension[];
  /** How long one run may take, in ms. */
  readonly timeoutMs?: number;
  /**
   * The sandbox for the agent this run starts (srt: Seatbelt on macOS,
   * bubblewrap on Linux). `"auto"` (the default) confines the run where the
   * sandbox works; `"strict"` refuses every run it cannot confine.
   * `{ dangerouslyUnsandboxed: "<why>" }` runs without it and prints your
   * reason; `{ external: "<what isolates it>" }` runs without it because
   * something else isolates the run. The same option, and the same shape, as
   * every other runner's.
   */
  readonly sandbox?: SandboxOption;
}

/** The plugin name loose skills run under: a skill is `<namespace>:<name>`. */
export const LOOSE_SKILLS_NAMESPACE = "testbud-loose-skills";

/** The project of a run that names none: an empty directory. */
export const EMPTY_PROJECT: Project = Object.freeze({
  files: Object.freeze({}),
});

/** Why one setup word was refused: a code a caller reads, beside the sentence. */
export type SetupIssueKind =
  | "not-a-project"
  | "extension-not-supported"
  | "invalid";

/** One reason a setup was refused. */
export interface SetupIssue {
  readonly kind: SetupIssueKind;
  readonly path: string;
  readonly message: string;
}

/** What the run's harness loads, for a kind it does not. */
export interface Loads {
  readonly harness: string;
  readonly extensionKinds: readonly ExtensionKind[];
}

/** No harness is known yet: any kind that is spelled as one is read. */
const ANY_HARNESS = "any-harness";
type LoadsOrAny = Loads | typeof ANY_HARNESS;

const isExtensionKind = (u: unknown): u is ExtensionKind =>
  u === "plugin" ||
  u === "skills" ||
  (typeof u === "string" && /^[^:]+:[^:]+$/.test(u));

/** One word, read: its value, or what is wrong with it. */
export type Read<T, I = SetupIssue> = Readonly<Result.Result<T, readonly I[]>>;

const invalid = (path: string, message: string): SetupIssue => ({
  kind: "invalid",
  path,
  message,
});

const refused = (...issues: readonly SetupIssue[]): Read<never> =>
  Result.fail(issues);

/** What is wrong with `read`; nothing when it was read. */
export const issuesOf = <T, I>(read: Read<T, I>): readonly I[] =>
  Result.isFailure(read) ? read.failure : [];

/** `v` as a record of its own fields, an `undefined` one dropped; else undefined. */
export function fieldsOf(
  v: unknown,
): Readonly<Record<string, unknown>> | undefined {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
  return R.pickBy(
    Object.fromEntries(Object.entries(ownFields(v))),
    R.isDefined,
  );
}

const isTextList = (v: unknown): v is readonly string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/** Every value of `reads`, or every issue. */
export function allRead<T, I>(
  reads: readonly Read<T, I>[],
): Read<readonly T[], I> {
  const issues = reads.flatMap((r) => issuesOf(r));
  return issues.length > 0
    ? Result.fail(issues)
    : Result.succeed(
        reads.flatMap((r) => (Result.isSuccess(r) ? [r.success] : [])),
      );
}

function readProject(raw: unknown): Read<Project> {
  if (typeof raw === "string")
    return refused({
      kind: "not-a-project",
      path: "project",
      message: `is a path as text: write project: { dir: ${JSON.stringify(raw)} }`,
    });
  const r = projectSchema.safeParse(fieldsOf(raw) ?? raw);
  if (r.success) return Result.succeed(r.data);
  return refused(
    ...r.error.issues.map(
      (i): SetupIssue => ({
        kind: "not-a-project",
        path: ["project", ...i.path.map(String)].join("."),
        message: i.message,
      }),
    ),
  );
}

const EXTENSION_FIELDS: readonly string[] = ["kind", "dir", "includeIgnored"];

/** The kind at `path`, one the harness loads. */
function readKind(
  raw: unknown,
  path: string,
  loads: LoadsOrAny,
): Read<ExtensionKind> {
  if (!isExtensionKind(raw))
    return refused(
      invalid(
        path,
        'is "plugin", "skills", or a harness\'s own kind, "<vendor>:<name>"',
      ),
    );
  if (loads === ANY_HARNESS || loads.extensionKinds.includes(raw))
    return Result.succeed(raw);
  const { harness, extensionKinds } = loads;
  const known =
    extensionKinds.length === 0
      ? "no extension"
      : `only ${extensionKinds.join(", ")}`;
  return refused({
    kind: "extension-not-supported",
    path,
    message: `${harness} loads ${known} for one run`,
  });
}

/** What is wrong with the ignored paths an extension carries. */
function ignoredIssues(raw: unknown, path: string): readonly SetupIssue[] {
  if (raw === undefined) return [];
  if (!isTextList(raw))
    return [invalid(path, "is a list of paths git ignores")];
  return raw
    .filter((one) => relPath(one) === undefined)
    .map((one) =>
      invalid(
        path,
        `${JSON.stringify(one)} is not a relative path inside the extension`,
      ),
    );
}

/** What is wrong with an extension beside its kind. */
function extensionIssues(
  e: Readonly<Record<string, unknown>>,
  at: string,
): readonly SetupIssue[] {
  const { dir, includeIgnored } = e;
  return [
    ...Object.keys(e)
      .filter((key) => !EXTENSION_FIELDS.includes(key))
      .map((key) =>
        invalid(
          `${at}.${key}`,
          `is not a field of an extension; it takes ${EXTENSION_FIELDS.join(", ")}`,
        ),
      ),
    ...(typeof dir === "string" && dir.trim().length > 0
      ? []
      : [invalid(`${at}.dir`, "is the directory that holds the extension")]),
    ...ignoredIssues(includeIgnored, `${at}.includeIgnored`),
  ];
}

function readExtension(
  raw: unknown,
  at: string,
  loads: LoadsOrAny,
): Read<Extension> {
  const e = fieldsOf(raw);
  if (e === undefined) return refused(invalid(at, "is { kind, dir }"));
  const kind = readKind(e["kind"], `${at}.kind`, loads);
  const issues = extensionIssues(e, at);
  if (!Result.isSuccess(kind)) return refused(...issuesOf(kind), ...issues);
  const { dir, includeIgnored } = e;
  if (issues.length > 0 || typeof dir !== "string") return refused(...issues);
  return Result.succeed({
    kind: kind.success,
    dir,
    ...(isTextList(includeIgnored) ? { includeIgnored } : {}),
  });
}

function readExtensions(
  raw: unknown,
  loads: LoadsOrAny,
): Read<readonly Extension[]> {
  if (!Array.isArray(raw))
    return refused(invalid("extensions", "is a list of { kind, dir }"));
  return allRead(
    raw.map((e: unknown, n) =>
      readExtension(e, `extensions.${String(n)}`, loads),
    ),
  );
}

function readTimeout(raw: unknown): Read<number> {
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0
    ? Result.succeed(raw)
    : refused(
        invalid("timeoutMs", "is a whole number of milliseconds, above 0"),
      );
}

function readSandbox(raw: unknown): Read<SandboxOption> {
  const problem = sandboxOptionProblem(raw);
  return problem === undefined
    ? // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- `sandboxOptionProblem` decodes the schema `SandboxOption` is bound to, and found nothing wrong
      Result.succeed(raw as SandboxOption)
    : refused(invalid("sandbox", problem));
}

/** Each setup word and its reader: a word of {@link Setup} without one does not compile. */
const READERS: {
  readonly [K in keyof Setup]-?: (
    raw: unknown,
    loads: LoadsOrAny,
  ) => Read<NonNullable<Setup[K]>>;
} = {
  project: readProject,
  extensions: readExtensions,
  timeoutMs: readTimeout,
  sandbox: readSandbox,
};

/** The words of {@link Setup}. */
export const SETUP_FIELDS: readonly string[] = Object.keys(READERS);

/**
 * What is wrong with `raw` as the setup word `word`, for a reader that does
 * not know the harness yet; undefined when nothing is.
 */
export function wordProblem(
  word: keyof Setup,
  raw: unknown,
): string | undefined {
  const issues = issuesOf<unknown, SetupIssue>(READERS[word](raw, ANY_HARNESS));
  return issues.length === 0
    ? undefined
    : issues.map((i) => `${i.path} ${i.message}`).join("; ");
}

/** The setup words among `fields`, read against what the harness loads. */
export function readSetup(
  fields: Readonly<Record<string, unknown>>,
  loads: Loads,
): Read<Setup> {
  const reads = allRead<Setup, SetupIssue>(
    Object.entries(READERS).flatMap(([word, read]) => {
      const raw = fields[word];
      if (raw === undefined) return [];
      const value: Read<unknown> = read(raw, loads);
      return [Result.map(value, (v): Setup => ({ [word]: v }))];
    }),
  );
  return Result.map(reads, (words) =>
    words.reduce<Setup>((all, one) => ({ ...all, ...one }), {}),
  );
}

/** What a world is built from: the one project and the extensions beside it. */
export interface WorldSource {
  readonly project: Project;
  readonly extensions: readonly Extension[];
}

/** The setup's project and extensions; no project is an empty directory. */
export const sourceOf = (setup: Setup): WorldSource => ({
  project: setup.project ?? EMPTY_PROJECT,
  extensions: setup.extensions ?? [],
});
