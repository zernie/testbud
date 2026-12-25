/**
 * A scripted tool turn on Codex, both ways across the wire, all pure:
 *
 * - OUT: {@link codexWireCall} turns `{ tool, input }` into the function call
 *   the mock serves. The script speaks the dialect's names (`shell`, as
 *   `codexDialect.unboundedTools` has it); the wire speaks the function the
 *   request declared. Measured on codex-cli 0.153.0: every model it knows
 *   declares the shell as `exec_command` taking `{ cmd }`, and a call to a
 *   function named `shell` comes back `unsupported call: shell` without
 *   running. So a `shell` turn is served as `exec_command` when the request
 *   declares it, and every other name goes out as written.
 * - BACK: {@link codexToolCall} reads the result the agent sent back for that
 *   call into a `ToolCall` in the script's vocabulary.
 *
 * Why the mock and not the run's output: plain `codex exec` prints a command
 * only as prose, and `codex exec --json` prints a `command_execution` item for
 * a command that RAN but none for one a PreToolUse hook blocked, and no hook
 * status lines at all (both measured on 0.153.0). The result the agent hands
 * the model is the one record that has every call, blocked ones included.
 */
import type { ToolCall } from "../../core/harness-driver.js";
import type { ResponsesOutput } from "../../entries/harness/kit.js";
import { codexDialect } from "./dialect.js";

type CallOutcome = ToolCall["outcome"];

/** One scripted tool turn, in the dialect's vocabulary. */
export interface CodexToolTurn {
  readonly tool: string;
  readonly input: Readonly<Record<string, unknown>>;
}

/** The function Codex declares for running a shell command (0.153.0). */
const EXEC_COMMAND = "exec_command";

const isShell = (tool: string): boolean =>
  (codexDialect.unboundedTools ?? []).includes(tool);

/** `{ command }` (the dialect's shell input, as on Claude Code's `Bash`) as `exec_command`'s `{ cmd }`. */
function execArguments(
  input: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  if (!("command" in input)) return input;
  const { command, ...rest } = input;
  return { ...rest, cmd: command };
}

/**
 * The function call that serves `turn`, given the function names the request
 * declared. Answered with `callId` in the agent's next request.
 */
export function codexWireCall(
  turn: CodexToolTurn,
  declared: readonly string[],
  callId: string,
): ResponsesOutput & { readonly kind: "function-call" } {
  const exec = isShell(turn.tool) && declared.includes(EXEC_COMMAND);
  return {
    kind: "function-call",
    name: exec ? EXEC_COMMAND : turn.tool,
    arguments: JSON.stringify(exec ? execArguments(turn.input) : turn.input),
    callId,
  };
}

/** How an `exec_command` result ends: the header line before `Output:`. */
type ExecEnd =
  | { readonly kind: "exited"; readonly code: number }
  | { readonly kind: "running" }
  | { readonly kind: "no-header" };

const EXITED = /^Process exited with code (-?\d+)$/;
const RUNNING = /^Process running with session ID \S+$/;

/**
 * Read the header of an `exec_command` result (measured on 0.153.0:
 * `Chunk ID: …`, `Wall time: …`, `Process exited with code N`,
 * `Original token count: …`, then `Output:` and the command's output).
 * Only the lines before `Output:` are read, so the command's own output can
 * never pose as its exit status.
 */
export function readExecEnd(result: string): ExecEnd {
  const lines = result.split("\n");
  const outputAt = lines.indexOf("Output:");
  const header = outputAt < 0 ? [] : lines.slice(0, outputAt);
  const code = header.map((l) => EXITED.exec(l)?.[1]).find(Boolean);
  if (code !== undefined) return { kind: "exited", code: Number(code) };
  return header.some((l) => RUNNING.test(l))
    ? { kind: "running" }
    : { kind: "no-header" };
}

/** Codex's own prose for a call it did not run, and what each says became of it. */
interface Notice {
  readonly starts: string;
  readonly state: "denied" | "failed";
}

/**
 * The whole result is one of these, measured on 0.153.0. A command that ran
 * cannot print one in its place: `exec_command` always puts its header first,
 * and an MCP tool's result starts with its own. A PostToolUse hook can: what it
 * writes REPLACES the result.
 */
const NOTICES: readonly Notice[] = [
  { starts: "Command blocked by PreToolUse hook: ", state: "denied" },
  { starts: "Tool call blocked by PreToolUse hook: ", state: "denied" },
  { starts: "unsupported call: ", state: "failed" },
  { starts: "failed to parse function arguments: ", state: "failed" },
  { starts: "apply_patch verification failed: ", state: "failed" },
];

/** A shell call an exec rule or the approval policy refused. */
const EXEC_NOTICES: readonly Notice[] = [
  {
    starts: 'exec_command failed: CreateProcess { message: "Rejected(',
    state: "denied",
  },
  { starts: "approval policy is Never; reject command", state: "denied" },
];

const noticed = (
  notices: readonly Notice[],
  result: string,
): CallOutcome | undefined => {
  const notice = notices.find((n) => result.startsWith(n.starts));
  return notice && { state: notice.state };
};

const byCode = (code: number): CallOutcome => ({
  state: code === 0 ? "succeeded" : "failed",
});

const unknown = (why: string): CallOutcome => ({ state: "unknown", why });

const WALL_TIME = /^Wall time: \S+ seconds$/;
const PATCH_EXIT = /^Exit code: (-?\d+)$/;

/**
 * The lines after a header that is ONLY a wall time, or none. Codex writes it
 * for an MCP tool, and for a patch it applied itself out of a shell command.
 */
function bareTimedBody(result: string): readonly string[] | undefined {
  const [time = "", output, ...body] = result.split("\n");
  return WALL_TIME.test(time) && output === "Output:" ? body : undefined;
}

/** A shell result with no exec header: a patch's own exit code, or no answer. */
function headerlessExec(result: string): CallOutcome {
  const [first = ""] = bareTimedBody(result) ?? [];
  const code = PATCH_EXIT.exec(first)?.[1];
  return code === undefined
    ? unknown(
        `Codex's result for the command carries no exit status (it starts "${result.split("\n", 1)[0].slice(0, 200)}")`,
      )
    : byCode(Number(code));
}

/** What became of an `exec_command` call. */
function execOutcome(result: string): CallOutcome {
  const end = readExecEnd(result);
  switch (end.kind) {
    case "exited":
      return byCode(end.code);
    case "running":
      return unknown("the command was still running when its result was read");
    case "no-header":
      return noticed(EXEC_NOTICES, result) ?? headerlessExec(result);
  }
}

/**
 * What became of any other call. An MCP tool's error and its success print the
 * same way (measured on 0.153.0), so its outcome is unknown.
 */
const otherOutcome = (result: string): CallOutcome =>
  bareTimedBody(result) === undefined
    ? { state: "succeeded" }
    : unknown(
        "Codex hands an MCP tool's error back in the same form as its success",
      );

/** What became of a call, from the result Codex handed the model for it. */
export const codexCallOutcome = (
  wireName: string,
  result: string,
): CallOutcome =>
  noticed(NOTICES, result) ??
  (wireName === EXEC_COMMAND ? execOutcome(result) : otherOutcome(result));

/** The MCP tool a scripted name calls. */
function mcpOf(token: string): ToolCall["mcp"] {
  const ref = codexDialect.mcpTool.read({ token, servers: [], place: "model" });
  return ref.kind === "mcp" && ref.server !== null && ref.tool !== null
    ? { server: ref.server, tool: ref.tool }
    : undefined;
}

/**
 * The tool call the agent made for `turn`, served as `wire`, with the result it
 * sent back: named and shaped as the script wrote it, so `check.tool("shell")`
 * reads the turn the test scripted. `shell` carries the command, the same
 * harness-neutral fact Claude Code's `Bash` call carries.
 */
export function codexToolCall(
  turn: CodexToolTurn,
  wireName: string,
  result: string,
): ToolCall {
  const command = turn.input.command;
  const mcp = mcpOf(turn.tool);
  return {
    name: turn.tool,
    input: turn.input,
    resultText: result,
    outcome: codexCallOutcome(wireName, result),
    ...(isShell(turn.tool) && typeof command === "string"
      ? { shell: command }
      : {}),
    ...(mcp === undefined ? {} : { mcp }),
  };
}
