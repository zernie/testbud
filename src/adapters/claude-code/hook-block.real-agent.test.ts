/**
 * Whether a hook that tries to stop a tool call does, on the real program and
 * a scripted model. The audit must complain exactly when the call still runs.
 *
 * WHAT IT DOES NOT COVER: a script the hook runs, which testbud does not open,
 * and the other events where a block has no effect (./event-capability.ts).
 */
import { describe, expect } from "vitest";

import { cleanupTmpDir } from "../../core/test-utils.js";
import { runHarnessTest } from "../../entries/index.js";
import { testOnAgent } from "../../testing/binaries.test-support.js";
import { harnessOn } from "../../testing/harnesses.test-support.js";
import {
  readBy,
  repoOnDisk,
  scanUnder,
} from "../../testing/shared-repo.test-support.js";
import { claudeCodeAdapter } from "./adapter.js";
import { claudeCodeRuntime } from "./runtime.js";

type Outcome = "runs" | "is stopped";

interface Case {
  readonly event: "PreToolUse" | "SessionStart";
  readonly command: string;
  readonly call: Outcome;
}

const says = (answer: object, then = "") =>
  `echo '${JSON.stringify(answer)}'${then}`;
const structured = (event: object) =>
  says({ hookSpecificOutput: { ...event, permissionDecision: "deny" } });

const CASES: Readonly<Record<string, Case>> = {
  "says nothing": { event: "PreToolUse", command: "true", call: "runs" },
  "exits 2": {
    event: "PreToolUse",
    command: "echo no >&2; exit 2",
    call: "is stopped",
  },
  'answers "block"': {
    event: "PreToolUse",
    command: says({ decision: "block", reason: "no" }),
    call: "is stopped",
  },
  'answers "block" and exits 2': {
    event: "PreToolUse",
    command: says({ decision: "block", reason: "no" }, "; exit 2"),
    call: "is stopped",
  },
  'answers "deny" in the field of "block"': {
    event: "PreToolUse",
    command: says({ decision: "deny", reason: "no" }),
    call: "runs",
  },
  "does that beside a halt": {
    event: "PreToolUse",
    command: says({ decision: "deny", continue: false }),
    call: "runs",
  },
  "gives the structured answer": {
    event: "PreToolUse",
    command: structured({ hookEventName: "PreToolUse" }),
    call: "is stopped",
  },
  "leaves the event's name out of it": {
    event: "PreToolUse",
    command: structured({}),
    call: "runs",
  },
  "exits 2 before the first call": {
    event: "SessionStart",
    command: "echo no >&2; exit 2",
    call: "runs",
  },
};

/** The settings file that wires the hook. */
const wired = ({ event, command }: Case) => ({
  ".claude/settings.json": JSON.stringify({
    hooks: { [event]: [{ hooks: [{ type: "command", command }] }] },
  }),
});

/** What became of the one Bash call of a session with the hook. */
async function callWith(hook: Case): Promise<Outcome> {
  const run = await runHarnessTest(harnessOn(claudeCodeAdapter, {}), {
    project: { files: wired(hook) },
    sandbox: { dangerouslyUnsandboxed: "hooks this file wrote" },
    model: [
      { tool: "Bash", input: { command: "echo ran > ran.txt" } },
      { text: "done" },
    ],
    timeoutMs: 60_000,
  });
  try {
    // Guards: a session that never got to the call, read as a stopped call.
    expect(run.toolCalls).toHaveLength(1);
    return run.file("ran.txt") === null ? "is stopped" : "runs";
  } finally {
    run.cleanup();
  }
}

/** What the audit reports of a repository with the hook. */
function reportedOn(hook: Case) {
  const dir = repoOnDisk({ files: wired(hook) });
  try {
    return scanUnder(dir, [readBy(claudeCodeAdapter)]).hookBlockFindings;
  } finally {
    cleanupTmpDir(dir);
  }
}

describe("a Bash call, when a hook", () => {
  const it = testOnAgent(claudeCodeRuntime);
  for (const [name, hook] of Object.entries(CASES))
    it(`${name}: ${hook.call}`, async () => {
      expect(await callWith(hook)).toBe(hook.call);
      // Guards (P0): a hook that blocks, called broken (#1641).
      const reported = hook.call === "runs" && hook.command !== "true";
      expect(reportedOn(hook)).toHaveLength(reported ? 1 : 0);
    });
});
