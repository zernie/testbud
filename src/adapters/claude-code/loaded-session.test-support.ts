/**
 * What the real `claude` loaded, off the `init` line that opens its
 * stream-json. Nothing listens at the model's address and a failed call is not
 * tried again, so the run ends by itself in under a second, with no model call.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { difference, isDefined } from "remeda";

import {
  lists,
  type AgentSession,
  type KnownLimit,
  type LoadingProbe,
  type SessionName,
} from "../../testing/loaded-session.test-support.js";
import { DROP_IN } from "../../testing/loading-matrix.test-support.js";
import { claudeCodeRuntime } from "./runtime.js";

/** Nothing listens here. */
const NO_MODEL = "http://127.0.0.1:9";

const Names = Schema.Array(Schema.String);
const InitLine = Schema.Struct({
  type: Schema.Literal("system"),
  subtype: Schema.Literal("init"),
  skills: Names,
  agents: Names,
  slash_commands: Names,
});
const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(InitLine));

/** A config folder that has been asked every first-run question, the folder's trust included. */
function trusting({ cwd, home }: AgentSession): string {
  const dir = join(home, "config");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, ".claude.json"),
    JSON.stringify({
      hasCompletedOnboarding: true,
      projects: { [cwd]: { hasTrustDialogAccepted: true } },
    }),
  );
  return dir;
}

/** One start of the real agent, to its end: what it printed. */
export function startSession(session: AgentSession): {
  readonly stdout: string;
  readonly stderr: string;
} {
  const plugin = [session.plugin]
    .filter(isDefined)
    .flatMap((dir) => ["--plugin-dir", dir]);
  // testbud:free-tier — nothing listens at the model's address it is given.
  return spawnSync(
    claudeCodeRuntime.agentBinary,
    ["-p", "hi", "--output-format", "stream-json", "--verbose", ...plugin],
    {
      cwd: session.cwd,
      encoding: "utf8",
      timeout: 20_000,
      killSignal: "SIGKILL",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        HOME: session.home,
        ...claudeCodeRuntime.wireMock(NO_MODEL).env,
        CLAUDE_CONFIG_DIR: trusting(session),
        CLAUDE_CODE_MAX_RETRIES: "0",
      },
    },
  );
}

function initOf(session: AgentSession): typeof InitLine.Type {
  const run = startSession(session);
  const init = run.stdout
    .split("\n")
    .flatMap((line) => Option.toArray(decodeLine(line)))
    .at(0);
  if (init === undefined)
    throw new Error(`claude printed no init line: ${run.stdout}${run.stderr}`);
  return init;
}

const AS_COMMAND =
  "Claude Code lists a SKILL.md in a plugin's commands folder as a skill; testbud reads every file there as a command";

/**
 * A plugin put whole into `.claude/skills/` brings its agents and commands too.
 * testbud reads such a folder for its skills alone.
 */
const partsOfDropIn = (session: SessionName): readonly KnownLimit[] =>
  (
    [
      ["agent", "agents/**"],
      ["command", "commands/**/!(SKILL).md"],
      ["skill", "commands/**/SKILL.md"],
    ] as const
  ).map(([surface, files]) => ({
    in: session,
    surface,
    files: `.claude/skills/${DROP_IN}/${files}`,
    is: "loaded, not read",
    why: "testbud reads a plugin in a skills folder for its skills alone",
  }));

export const claudeLoads: LoadingProbe = {
  ask: (session) => {
    const { skills, agents, slash_commands } = initOf(session);
    return {
      skill: lists(skills),
      agent: lists(agents),
      // A skill is listed as a slash command too.
      command: lists(difference(slash_commands, skills)),
    };
  },
  limits: [
    ...partsOfDropIn("root"),
    ...partsOfDropIn("loose"),
    {
      in: "loose",
      surface: "command",
      files:
        ".claude/skills/{no-manifest/commands/**,drop-in/commands/**/SKILL.md}",
      is: "read, not loaded",
      // TODO(#1505): a commands folder inside a skills folder is read as commands.
      why: "testbud takes any commands folder below .claude/skills/ for commands",
    },
    {
      in: "nested",
      surface: "skill",
      files: `.claude/skills/${DROP_IN}/**`,
      is: "read, not loaded",
      why: "a plugin in a skills folder loads in a session of that folder's own project, not in one started below it; testbud's reading of the root is of a session at the root",
    },
    {
      in: "installed",
      surface: "skill",
      files: "commands/**/SKILL.md",
      is: "loaded, not read",
      why: AS_COMMAND,
    },
    {
      in: "installed",
      surface: "command",
      files: "commands/**/SKILL.md",
      is: "read, not loaded",
      why: AS_COMMAND,
    },
  ],
};
