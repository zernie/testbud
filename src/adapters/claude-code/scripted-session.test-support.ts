/**
 * One session of the real `claude` on a scripted model, with what a harness
 * test does not take: MCP servers of the user's own config, and a plugin
 * installed from a marketplace. Everything it loads, the caller wrote.
 */
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  startMock,
  type ModelRequest,
  type ModelTurn,
} from "../../mock-model.js";
import { layDown } from "../../testing/mcp-repositories.test-support.js";
import {
  runToEnd,
  type Printed,
} from "../../testing/run-to-end.test-support.js";
import { MCP_NONBLOCKING_ENV } from "./harness-world.js";
import { claudeCodeRuntime } from "./runtime.js";

/** The start of one session. */
export interface ScriptedSession {
  /** A folder of its own: the session's home is made in it. */
  readonly at: string;
  /** The folder it runs in. */
  readonly cwd: string;
  /** Loaded for this session alone, each from its folder (`--plugin-dir`). */
  readonly plugins?: readonly string[];
  /** Installed first, as a person does: a marketplace's folder and a plugin's id. */
  readonly installed?: { readonly market: string; readonly id: string };
  /** The user's own MCP servers, the ones in `~/.claude.json`. */
  readonly userServers?: Readonly<Record<string, object>>;
  readonly model?: readonly ModelTurn[];
  /**
   * Somebody can be asked, as in a terminal: the session then has the tools
   * that put a question to a person, which a plain `-p` run never has.
   */
  readonly attended?: true;
}

const Names = Schema.Array(Schema.String);
const InitLine = Schema.Struct({
  type: Schema.Literal("system"),
  subtype: Schema.Literal("init"),
  skills: Names,
  agents: Names,
  slash_commands: Names,
});
const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(InitLine));

/** What a session said it has, by the names it gives them, and all it printed. */
export interface Started {
  readonly skills: readonly string[];
  readonly agents: readonly string[];
  readonly commands: readonly string[];
  readonly stdout: string;
  readonly requests: readonly ModelRequest[];
}

interface Run {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** What `claude plugin …` prints last, once its files are written. */
const PLUGIN_DONE = "✔ Success";

/** The last line of a stream-json session that ended well. */
const ResultLine = Schema.Struct({
  type: Schema.Literal("result"),
  is_error: Schema.Literal(false),
});
const decodeResult = Schema.decodeUnknownOption(
  Schema.fromJsonString(ResultLine),
);
const sessionDone = (stdout: string): boolean =>
  stdout.split("\n").some((line) => Option.isSome(decodeResult(line)));

/** One run of `claude` to its end; what it printed. */
const claude = (
  args: readonly string[],
  run: Run,
  saysDone: (stdout: string) => boolean,
): Promise<Printed> =>
  runToEnd({ binary: claudeCodeRuntime.agentBinary, args, ...run, saysDone });

/** One `claude plugin` command. */
const claudePlugin = (args: readonly string[], run: Run): Promise<Printed> =>
  claude(["plugin", ...args], run, (stdout) => stdout.includes(PLUGIN_DONE));

/** The variables of a session with a home of its own under `at`. */
function envOf(session: ScriptedSession, url: string): Run["env"] {
  const home = join(session.at, "home");
  const config = join(home, "config");
  layDown(config, {
    ".claude.json": JSON.stringify({
      hasCompletedOnboarding: true,
      projects: {
        [realpathSync(session.cwd)]: { hasTrustDialogAccepted: true },
      },
      mcpServers: session.userServers ?? {},
    }),
  });
  return {
    PATH: process.env.PATH,
    HOME: home,
    TMPDIR: process.env.TMPDIR,
    ...claudeCodeRuntime.wireMock(url).env,
    CLAUDE_CONFIG_DIR: config,
    CLAUDE_CODE_MAX_RETRIES: "0",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    [MCP_NONBLOCKING_ENV]: "0",
  };
}

/** Runs the session to its end. Throws when it does not start or does not end well. */
export async function runSession(session: ScriptedSession): Promise<Started> {
  mkdirSync(session.cwd, { recursive: true });
  const mock = await startMock(session.model ?? [{ text: "ok" }]);
  try {
    const run = { cwd: session.cwd, env: envOf(session, mock.url) };
    if (session.installed !== undefined) {
      const { market, id } = session.installed;
      await claudePlugin(["marketplace", "add", market], run);
      await claudePlugin(["install", id], run);
    }
    const plugins = (session.plugins ?? []).flatMap((p) => ["--plugin-dir", p]);
    const asks =
      session.attended === true ? ["--permission-prompt-tool", "stdio"] : [];
    const print = ["-p", "hi", "--output-format", "stream-json", "--verbose"];
    const { stdout } = await claude(
      [...print, ...plugins, ...asks],
      run,
      sessionDone,
    );
    const init = stdout
      .split("\n")
      .flatMap((line) => Option.toArray(decodeLine(line)))
      .at(0);
    if (init === undefined)
      throw new Error(`claude printed no init line: ${stdout}`);
    const { skills, agents, slash_commands: commands } = init;
    return { skills, agents, commands, stdout, requests: mock.requests };
  } finally {
    mock.close();
  }
}
