/**
 * TASK and RUN: what one agent run is asked to do, and what it leaves.
 *
 * A task maps a case to a `RunRequest`, harness-neutral data; the engine runs
 * it and hands the scorer a `Run`. Every fact on a run says whether the harness
 * reported it: a cost is `Reported`, a skill list is `observable` or not, and a
 * shell command is `ShResult`, where only a command that RAN has an exit code.
 *
 * Pure: types and mappers.
 */
import type { RunUsage } from "../eval-driver.js";
import type { Facts, SkillFacts, ToolCall } from "../harness-driver.js";
import type { ConfineResult } from "../confine.js";
import type { Reported } from "../reported.js";
import { seal } from "../future.js";
import { parseToolStubs } from "../eval-spec-parse.js";
import type { StubCall, ToolStub } from "../stub-rules.js";
export {
  RunWorkspaceSchema,
  type RunChange,
  type RunWorkspace,
} from "./run-workspace.js";
export type { RunSubagent } from "./run-subagent.js";
import type { RunSubagent } from "./run-subagent.js";
import { requestClash } from "./request-clash.js";
import * as Schema from "effect/Schema";
import {
  RunWorkspaceSchema,
  type RunChange,
  type RunWorkspace,
} from "./run-workspace.js";

declare const agentBrand: unique symbol;

/**
 * Text the AGENT produced (its reply, a file it wrote, a command's stdout in
 * its tree). A report may not hold one (`ReportPath`): a gate over the agent's
 * own words is a gate the agent can write.
 *
 * @public
 */
export type AgentText = string & { readonly [agentBrand]: true };

/** Mark `s` as the agent's. The one place the brand is minted. */
export const agentText = (s: string): AgentText =>
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a brand is minted by an assertion; this is its only mint.
  s as AgentText;

const Files = Schema.Record(Schema.String, Schema.String);

const PROMPT = Schema.String.check(
  Schema.makeFilter((p) =>
    p.trim().length > 0
      ? undefined
      : "prompt is blank: give the agent the task this run measures",
  ),
);

const PLUGINS = Schema.Array(Schema.String).check(
  Schema.makeFilter((ps) =>
    ps.length > 0
      ? undefined
      : "plugin is an empty list: name a plugin dir, or leave plugin out",
  ),
);

const TIMEOUT_MS = Schema.Finite.check(
  Schema.makeFilter((ms) =>
    ms > 0
      ? undefined
      : `timeoutMs is ${String(ms)}: a run needs a time above 0 ms; leave timeoutMs out for the harness's default`,
  ),
);

const NOT_BLANK_TOOL = Schema.String.check(
  Schema.makeFilter((t) =>
    t.trim().length > 0
      ? undefined
      : "interceptTools: a tool name is blank: name the tool to deny",
  ),
);

/** One tool call the run denies: `ToolIntercept`, as data. */
const TOOL_INTERCEPT = Schema.Struct({
  tool: NOT_BLANK_TOOL,
  when: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Union([
        Schema.String,
        Schema.Finite,
        Schema.Boolean,
        Schema.instanceOf(RegExp),
      ]),
    ),
  ),
  denyReason: Schema.optional(Schema.String),
});

/**
 * A list of `T`, each read by `parse`, the one parser of `T` (it throws with
 * the field to fix). The declared guard says only that the value is a list;
 * the check then runs `parse` over it, so a value decodes exactly when the
 * parser accepts it, and its refusal names what is wrong.
 */
function listParsedBy<T>(
  parse: (raw: unknown) => readonly T[],
  expected: string,
) {
  const refusal = (raw: readonly unknown[]): string | undefined => {
    try {
      parse(raw);
      return undefined;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
  const isList = (u: unknown): u is readonly T[] => Array.isArray(u);
  return Schema.declare(isList, { expected }).check(Schema.makeFilter(refusal));
}

/**
 * The stubs a run puts on PATH (`ToolStub`), read by the one stub parser: a
 * stateful `g`/`y` RegExp, a misplaced `rest`, two stubs of one name are
 * refused.
 */
const TOOL_STUBS = listParsedBy<ToolStub>(
  (raw) => parseToolStubs(raw, "experimental_stubs"),
  "a list of tool stubs",
);

/**
 * The harness-neutral request for one agent run, as a schema: every request a
 * task returns is decoded with it when the run is PLANNED, unknown keys
 * refused, and so is a request that could not run as written (a blank prompt,
 * a timeout of 0, a plugin beside a skills dir, stubs with no skills, a
 * workspace beside a project dir).
 */
export const RunRequestSchema = Schema.Struct({
  prompt: PROMPT,
  /** A plugin dir installed for the run, or several. */
  plugin: Schema.optional(Schema.Union([Schema.String, PLUGINS])),
  skillsDir: Schema.optional(Schema.String),
  /** The project the agent starts in: a dir, or literal files. */
  project: Schema.optional(
    Schema.Union([Schema.String, Schema.Struct({ files: Files })]),
  ),
  settings: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  model: Schema.optional(Schema.String),
  effort: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
  tools: Schema.optional(Schema.Array(Schema.String)),
  allowedTools: Schema.optional(Schema.Array(Schema.String)),
  permissionMode: Schema.optional(Schema.String),
  stubSkillBodies: Schema.optional(Schema.Boolean),
  timeoutMs: Schema.optional(TIMEOUT_MS),
  interceptTools: Schema.optional(Schema.Array(TOOL_INTERCEPT)),
  experimental_stubs: Schema.optional(TOOL_STUBS),
  experimental_workspace: Schema.optional(RunWorkspaceSchema),
}).check(Schema.makeFilter(requestClash));

/** The plugin dirs a request installs, one or several, as a list. */
export function pluginsOf(r: Pick<RunRequest, "plugin">): readonly string[] {
  if (r.plugin === undefined) return [];
  return typeof r.plugin === "string" ? [r.plugin] : r.plugin;
}

/**
 * A project given as literal files (`RunRequest.project`).
 *
 * @public
 */
export interface RunProjectFiles {
  /** Each file's text, by its path in the project. */
  readonly files: { readonly [path: string]: string };
}

/**
 * The request for one agent run. Written out rather than derived from
 * {@link RunRequestSchema}, so a public eval's types carry no schema library;
 * `run.test.ts` fails tsc when the two drift.
 *
 * @public
 */
export interface RunRequest {
  /** The task, not blank. */
  readonly prompt: string;
  /**
   * A plugin dir installed for the run, or several (a list that is not empty).
   * Not beside `skillsDir`.
   */
  readonly plugin?: string | readonly string[];
  /** A loose dir of `<name>/SKILL.md` skills, installed as one plugin. Not beside `plugin`. */
  readonly skillsDir?: string;
  /** The project the agent starts in: a dir, or literal files. */
  readonly project?: string | RunProjectFiles;
  readonly settings?: { readonly [key: string]: unknown };
  readonly model?: string;
  readonly effort?: string | number;
  /**
   * The built-in tools that EXIST in the run, by name: the agent is offered no
   * other, whatever the project's settings say. Absent: every tool the harness
   * has; `[]`: none. An MCP tool is not a built-in one and is not listed here.
   * Needs `allowedTools` beside it, since a tool that exists may still need
   * approval. A run whose harness says it started with other tools is a setup
   * failure, never a score.
   */
  readonly tools?: readonly string[];
  /**
   * The tools the run approves in advance: a call to one runs without asking,
   * and in a run with nobody to ask any other call that needs approval is
   * refused. An entry may be a permission rule (`Bash(git *)`). It never limits
   * which tools exist. Absent: the harness's default list; `[]`: none.
   */
  readonly allowedTools?: readonly string[];
  /**
   * The permission mode the run STARTS in, one of the harness's own (Claude
   * Code: `default`, `acceptEdits`, `plan`, `dontAsk`, ...). Absent: the eval's
   * `permissionMode`, else the one `settings` name, else the harness's default.
   * A run that starts in another mode is a setup failure, never a score, also
   * when nobody named one. The agent may leave the mode later in the run.
   */
  readonly permissionMode?: string;
  /** Install each skill with its body stubbed: needs `plugin` or `skillsDir`. */
  readonly stubSkillBodies?: boolean;
  /**
   * How long the whole run may go, in ms, above 0, every subagent it starts
   * included; absent: the harness's default.
   */
  readonly timeoutMs?: number;
  /**
   * Tool calls the run denies instead of running: each call that matches is
   * blocked before it runs, and the model is told it was blocked. The call
   * still appears in `run.toolCalls`, with its input, so a scorer asserts on
   * the attempt (`run.toolCalls.items.some((c) => c.name === "Bash")`). A
   * harness that cannot deny a call this way refuses the request before any
   * run, and so does a request whose `settings` turn every hook off.
   */
  readonly interceptTools?: readonly ToolIntercept[];
  /**
   * Fake binaries the run finds first on its PATH: each `ToolStub` answers a
   * command (`gh`, `git`, `curl`) per invocation, by its rules over the argv,
   * and never runs the real tool. Build one with `experimental_stub` from
   * `testbud/fixtures`. Every call is recorded in `run.experimental_stubCalls`;
   * a call no rule answers loses the run, so a fixture that is missing an
   * answer never scores. A harness that does not run its shell commands with
   * the run's PATH refuses the request before any run.
   *
   * @experimental The shape may change.
   */
  readonly experimental_stubs?: readonly ToolStub[];
  /**
   * Start the agent in a copy of a git repository on this machine instead of
   * an empty tree or a `project`: the commit's stored files (never an
   * untracked or ignored one), with `project: { files }` written over them.
   * What the agent then changed is `run.experimental_changes()`. A harness
   * that does not start its agent in the run's directory refuses the request
   * before any run.
   *
   * @experimental The shape may change.
   */
  readonly experimental_workspace?: RunWorkspace;
}

/**
 * A tool call a run denies (`RunRequest.interceptTools`): the call is blocked
 * before it runs, never executed, and the model is told so. Its input is still
 * recorded, so the attempt can be scored.
 *
 * @public
 */
export interface ToolIntercept {
  /** The tool to deny (e.g. `"Bash"`, `"WebFetch"`, `"mcp__img__gen"`). */
  readonly tool: string;
  /**
   * Deny only calls whose input matches every key: a dot path into the input,
   * and a value it must equal, or a `RegExp` its text must match (deny
   * `git push` and let other `Bash` run). Absent: every call to `tool`.
   */
  readonly when?: {
    readonly [path: string]: string | number | boolean | RegExp;
  };
  /**
   * What the model is told when the call is denied. Phrase it as "this was
   * blocked, do not retry", never as a result. Absent: testbud's own wording.
   */
  readonly denyReason?: string;
}

/**
 * What `run.sh` saw. Only a command that RAN has an exit code: "could not run"
 * and "ran and failed" are separate states, never one empty string. New
 * states may be added in a minor release. Its `~future` arm, which no value
 * holds, stands for them: a `switch` without a `default` branch does not
 * compile.
 *
 * @public
 */
export type ShResult =
  | {
      readonly state: "exited";
      readonly exitCode: number;
      readonly stdout: AgentText;
    }
  | { readonly state: "timed-out"; readonly afterMs: number }
  | { readonly state: "killed"; readonly signal: string }
  | { readonly state: "not-started"; readonly why: string }
  | { readonly state: "~future"; readonly "~unconstructible": never };

/**
 * What `run.file` read: the file's text, no file there, or a file it could
 * not read (a directory, no permission). Narrow on `state`; new states may be
 * added in a minor release. Its `~future` arm, which no value holds, stands
 * for them: a `switch` without a `default` branch does not compile.
 *
 * @public
 */
export type RunFile =
  | { readonly state: "present"; readonly text: AgentText }
  | { readonly state: "absent" }
  | { readonly state: "unreadable"; readonly why: string }
  | { readonly state: "~future"; readonly "~unconstructible": never };

/**
 * What one finished run carries. A run that did not complete (one the timeout
 * killed, a crash, a turn the harness marked failed) is dropped as errored
 * before the scorer sees it, so there is no exit code or timeout flag here. A
 * later release may score a run stopped by a limit its own request set.
 * Fields are added in minor releases: build a test's run with `fakeRun`
 * (`testbud/eval/testing`) rather than a literal of every field.
 *
 * @public
 */
export interface Run {
  readonly "~unconstructible": never;
  /** The tools the agent called, or why the harness captured none (a run that was not streamed). */
  readonly toolCalls: Facts<ToolCall>;
  /**
   * The answer the agent ended the run with. An agent that waited for
   * background work and then answered again ends with the later answer.
   */
  readonly output: AgentText;
  readonly replies: Facts<string>;
  /**
   * The model turns the run's own agent took, from its start to its end, or
   * why the harness reported none (a run the timeout killed). A subagent's
   * turns are not among them; `usage` does count what they spent.
   */
  readonly turns: Reported<number>;
  readonly skills: SkillFacts;
  /**
   * The run's working directory: a path where the agent ran, which need not
   * exist on the machine that scores. Read files with `file`, not with `fs`.
   */
  readonly cwd: string;
  readonly usage: RunUsage;
  /**
   * A file in the final tree, as {@link RunFile} says. Await it: reading
   * `state` off the promise itself throws, so a JavaScript scorer that forgot
   * `await` fails by name instead of reading `undefined`.
   */
  file(path: string): Promise<RunFile>;
  /**
   * A command in the final tree, run where the agent ran (in a confined
   * trial, inside its sandbox). Await it: it
   * runs without blocking other trials, and reading `state` off the promise
   * itself throws. A scorer that tests the promise itself
   * (`run.sh(x) ? 1 : 0`) is not caught: a Promise is always truthy.
   */
  sh(command: string): Promise<ShResult>;
  /**
   * Each call the run's stub binaries answered (`RunRequest.experimental_stubs`),
   * in order: the tool, its argv, and which rule answered. A run that stubs
   * nothing has no stub log (`observable: false`), never an empty one. A run
   * with a call no rule answered is lost, never scored, so every call here
   * was answered.
   *
   * @experimental The shape may change.
   */
  readonly experimental_stubCalls: Facts<StubCall>;
  /**
   * What the agent changed in its `experimental_workspace` copy, read when
   * asked: a scorer that never calls it costs no git work. Await it. A run
   * with no workspace has no list (`observable: false`), never an empty one,
   * and so does a run whose changes git could not list whole (a nested
   * repository the agent left without a commit). A file git ignores is not
   * listed, nor is a path the harness itself writes there before the agent
   * starts.
   *
   * @experimental The shape may change.
   */
  experimental_changes(): Promise<Facts<RunChange>>;
  /**
   * Each subagent the run's own agent started, in the order it started them:
   * its name, the tools it called and the text it returned. A subagent that
   * another subagent started is not listed: its start is a call in that
   * subagent's `toolCalls`. A harness whose output testbud cannot read
   * subagents from, or a run whose tool calls were not captured, has no list
   * (`observable: false`), never an empty one, so "no subagent ran" is only
   * ever `observable: true` with no items.
   *
   * @experimental The shape may change.
   */
  readonly experimental_subagents: Facts<RunSubagent>;
}

/** The fields a `RunFile`, `ShResult` or list of changes may carry: each throws on the promise. */
const RESULT_FIELDS = [
  "state",
  "text",
  "why",
  "exitCode",
  "stdout",
  "afterMs",
  "signal",
  "observable",
  "items",
] as const;

/** Why reading a result's field off `method`'s promise throws. */
export const unawaitedRefusal = (method: string): string =>
  `${method} returns a Promise: await it`;

/**
 * `p`, whose result fields throw when read off the promise itself: the JS
 * scorer that wrote `run.sh(x).state` without `await` fails by name.
 */
export function awaitOnly<T>(p: Promise<T>, method: string): Promise<T> {
  const refuse = (): never => {
    throw new TypeError(unawaitedRefusal(method));
  };
  // eslint-disable-next-line functional/immutable-data -- the promise is the value handed out; only getters that refuse are added to it.
  return Object.defineProperties(
    p,
    Object.fromEntries(RESULT_FIELDS.map((f) => [f, { get: refuse }])),
  );
}

/** A sandboxed command's outcome as `run.sh` reports it. */
export function shResultOfConfined(
  r: ConfineResult,
  timeoutMs: number,
): ShResult {
  if (!r.launched)
    return {
      state: "not-started",
      why: `the sandbox did not start it: ${r.stderr}`,
    };
  if (r.timedOut) return { state: "timed-out", afterMs: timeoutMs };
  return exitedOrKilled(r.status, r.signal, r.stdout);
}

/** The fields of a host `spawnSync` result `run.sh` reads. */
export interface SpawnOutcome {
  readonly status: number | null;
  readonly signal: string | null;
  readonly stdout: string;
  /** Set when the process could not start (ENOENT) or was stopped by `timeout`. */
  readonly error?: { readonly code?: string; readonly message: string };
}

/** A host command's outcome as `run.sh` reports it. */
export function shResultOfSpawn(r: SpawnOutcome, timeoutMs: number): ShResult {
  if (r.error?.code === "ETIMEDOUT")
    return { state: "timed-out", afterMs: timeoutMs };
  if (r.error !== undefined)
    return { state: "not-started", why: r.error.message };
  return exitedOrKilled(r.status, r.signal, r.stdout);
}

function exitedOrKilled(
  status: number | null,
  signal: string | null,
  stdout: string,
): ShResult {
  if (status !== null)
    return {
      state: "exited",
      exitCode: status,
      stdout: agentText(stdout.trim()),
    };
  return { state: "killed", signal: signal ?? "unknown signal" };
}

/**
 * A finished run, from its fields and the agent's reply as plain text: how
 * testbud builds the sealed `Run` a scorer reads.
 */
export const finishedRun = (
  fields: Omit<Run, "output" | "~unconstructible"> & {
    readonly output: string;
  },
): Run => seal<Run>({ ...fields, output: agentText(fields.output) });
