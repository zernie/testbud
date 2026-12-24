/**
 * The options of `claudeCode(...)` and the `"skills"` extension kind on a
 * scripted run of the REAL `claude` binary against the mock model: no key, no
 * cost; skipped where the CLI is absent.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";

import { LOOSE_SKILLS_NAMESPACE } from "../../core/run-setup.js";
import { makeTmpDir } from "../../core/tmp-root.js";
import { runHarnessTest } from "../../entries/index.js";
import { testWithBinary } from "../../testing/binaries.test-support.js";
import { claudeCode } from "./harness.js";
import { claudeCodeRuntime } from "./runtime.js";

// Guards: testbud#984 — where CI requires claude, a missing or broken claude
// fails these tests by name instead of skipping them.
const realClaude = testWithBinary(claudeCodeRuntime.agentBinary);

const RUN = {
  sandbox: { dangerouslyUnsandboxed: "a test fixture we wrote" },
  timeoutMs: 120_000,
  model: [{ text: "done" }],
} as const;

/** A folder with one loose skill. */
function skillFolder(name: string): string {
  const dir = makeTmpDir("skill-folder");
  mkdirSync(join(dir, name));
  writeFileSync(
    join(dir, name, "SKILL.md"),
    `---\nname: ${name}\ndescription: Says the word ${name}.\n---\n\nSay BODY-OF-${name}.\n`,
  );
  return dir;
}

realClaude(
  "every skills folder loads, and a scripted Skill call runs one",
  async () => {
    const skill = `${LOOSE_SKILLS_NAMESPACE}:second`;
    const r = await runHarnessTest(claudeCode(), {
      ...RUN,
      extensions: ["first", "second"].map((name) => ({
        kind: "skills",
        dir: skillFolder(name),
      })),
      model: [{ tool: "Skill", input: { skill } }, { text: "done" }],
    });
    try {
      const loaded = r.loaded.skills.observable ? r.loaded.skills.items : [];
      expect(loaded).toContain(`${LOOSE_SKILLS_NAMESPACE}:first`);
      expect(loaded).toContain(skill);
      // Guards: the skill's own text reached the model, from its own folder.
      const sent = r.modelRequests.flatMap((q) =>
        q.messages.map((m) => m.text),
      );
      expect(sent.join("\n")).toContain("BODY-OF-second");
      expect(r.toolCalls[0]?.outcome.state).toBe("succeeded");
    } finally {
      r.cleanup();
    }
  },
  150_000,
);

realClaude(
  "permissionMode is the mode the run starts in",
  async () => {
    const r = await runHarnessTest(claudeCode({ permissionMode: "plan" }), RUN);
    try {
      // Guards: the binary's own word for the mode, not the flag that was sent.
      expect(r.stdout).toContain('"permissionMode":"plan"');
    } finally {
      r.cleanup();
    }
  },
  150_000,
);

realClaude(
  "settings go above the project's own, userSettings below them",
  async () => {
    const say = (word: string) => ({
      env: { WHO: word },
      permissions: { allow: ["Bash"] },
    });
    const who = async (options: Parameters<typeof claudeCode>[0]) => {
      const r = await runHarnessTest(claudeCode(options), {
        ...RUN,
        project: {
          files: { ".claude/settings.json": JSON.stringify(say("project")) },
        },
        model: [
          { tool: "Bash", input: { command: "printf %s $WHO" } },
          { text: "done" },
        ],
      });
      r.cleanup();
      return r.toolCalls[0]?.resultText;
    };
    // Guards: the two words are two layers, not two names of one file.
    expect(await who({ settings: say("above") })).toBe("above");
    expect(await who({ userSettings: say("below") })).toBe("project");
  },
  300_000,
);

realClaude(
  "a mode the binary did not start in fails the run",
  async () => {
    const run = runHarnessTest(claudeCode({ permissionMode: "auto" }), RUN);
    // Guards: a test of a mode never passes over a run in another one.
    await expect(run).rejects.toThrow(/auto/);
  },
  150_000,
);
