/**
 * What the real `codex` loaded, off `codex debug prompt-input`: the input it
 * would send the model, printed without sending it.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import {
  lists,
  type AgentSession,
  type Loaded,
  type LoadingProbe,
} from "../../testing/loaded-session.test-support.js";
import { listedSkills } from "./offered-skills.js";
import { codexRuntime } from "./runtime.js";

function skillsOf({ cwd, home }: AgentSession): Loaded {
  const codexHome = join(home, ".codex");
  mkdirSync(codexHome, { recursive: true });
  // testbud:free-tier — `debug prompt-input` prints the input and sends nothing.
  const run = spawnSync(
    codexRuntime.agentBinary,
    ["debug", "prompt-input", "hi"],
    {
      cwd,
      encoding: "utf8",
      timeout: 20_000,
      killSignal: "SIGKILL",
      stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: codexHome },
    },
  );
  const facts = listedSkills(`{"input":${run.stdout}}`);
  if (!facts.observable) throw new Error(`${facts.why}: ${run.stderr}`);
  return lists(facts.items);
}

export const codexLoads: LoadingProbe = {
  ask: (session) => ({
    skill: skillsOf(session),
    agent: {
      kind: "does-not-say",
      why: "Codex has no folder of agents, and its input names none",
    },
    command: {
      kind: "does-not-say",
      why: "Codex expands a custom prompt when a person types it, and its input names none",
    },
  }),
  limits: [],
};
