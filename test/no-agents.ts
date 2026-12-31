/**
 * Vitest global setup of the `unit` project: a folder of programs named like the
 * agents, each of which refuses and says how the file must be called.
 * `no-agents.setup.ts` puts it first on the PATH of every file that may not
 * start one. The names come from the adapters, so a new agent is refused with no
 * list to edit.
 *
 * It stops a program started by its NAME, however the test spells that. A test
 * that starts one by its full path gets past it.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { agentPrograms } from "../src/testing/agent-programs.test-support.js";
import {
  REAL_AGENT_SUFFIX,
  STUBS_ENV,
} from "../src/testing/real-agent-files.test-support.js";

/** Holds the PATH without the stubs. */
export const PLAIN_PATH_ENV = "TESTBUD_PLAIN_PATH";

/** Write the stubs; return their teardown. */
export default function setup(): () => void {
  const dir = mkdtempSync(join(tmpdir(), "testbud-no-agents-"));
  for (const program of agentPrograms())
    writeFileSync(
      join(dir, program),
      `#!/bin/sh\necho "a unit test may not start ${program}: call the test file <name>${REAL_AGENT_SUFFIX}" >&2\nexit 97\n`,
      { mode: 0o755 },
    );
  process.env[STUBS_ENV] = dir;
  process.env[PLAIN_PATH_ENV] = process.env["PATH"] ?? "";
  return () => {
    rmSync(dir, { recursive: true, force: true });
  };
}
