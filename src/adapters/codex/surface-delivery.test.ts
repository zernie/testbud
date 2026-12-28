/**
 * What a test on Codex really covers, surface by surface: the real `codex`
 * runs against a scripted model, and the text of each file must come back in
 * the trace. It holds the "Codex: test" column of `docs/harness-testing.md`.
 *
 * A `gap` with a run asserts the gap: when it closes, the test fails and names
 * the cell to change.
 */
import { runHarnessTest } from "../../entries/index.js";
import {
  describeSurfaces,
  type SurfaceProof,
} from "../../testing/surface-matrix.test-support.js";
import { codex } from "./harness.js";
import { codexRuntime } from "./runtime.js";

type Spec = Parameters<typeof runHarnessTest>[1];
type Files = Readonly<Record<string, string>>;

const shell = (command: string): Partial<Spec> => ({
  model: [{ tool: "shell", input: { cmd: command } }, { text: "ok" }],
});

const seen = (shows: string, files: Files, spec: Partial<Spec> = {}) => ({
  shows,
  run: () =>
    runHarnessTest(codex(), {
      project: { files },
      prompt: "hi",
      model: [{ text: "ok" }],
      timeoutMs: 100_000,
      sandbox: { dangerouslyUnsandboxed: "a test fixture we wrote" },
      ...spec,
    }),
});

const absent: SurfaceProof = { kind: "absent" };

describeSurfaces(
  { title: "Codex", binary: codexRuntime.agentBinary },
  {
    hooks: {
      kind: "run",
      mark: "🟡",
      ...seen(
        "MARK_HOOK",
        {
          // Run by its own path, as a project writes it (#927).
          "deny.sh": "#!/bin/sh\necho MARK_HOOK >&2; exit 2",
          ".codex/hooks.json": JSON.stringify({
            hooks: {
              PreToolUse: [
                {
                  matcher: "^Bash$",
                  hooks: [{ type: "command", command: "./deny.sh" }],
                },
              ],
            },
          }),
        },
        shell("echo hi"),
      ),
    },
    editHooks: { kind: "gap", issue: 936 },
    quietHooks: { kind: "untried", issue: 1428 },
    instructions: {
      kind: "run",
      mark: "✅",
      ...seen("MARK_ROOT", { "AGENTS.md": "MARK_ROOT" }),
    },
    // A test starts at the root, where Codex loads no folder's file
    // (`model-request.test.ts` asserts that half).
    folderInstructions: {
      kind: "run",
      mark: "🟡",
      ...seen("MARK_LOCAL", {
        "AGENTS.md": "root",
        "AGENTS.override.md": "MARK_LOCAL",
      }),
    },
    scopedRules: absent,
    skills: {
      kind: "run",
      mark: "🟡",
      ...seen(
        "MARK_SKILL",
        {
          ".agents/skills/s/SKILL.md":
            "---\nname: s\ndescription: d\n---\nMARK_SKILL",
        },
        { prompt: "$s go" },
      ),
    },
    // Codex offers the subagent; no test here runs one.
    subagents: {
      kind: "run",
      mark: "🟡",
      ...seen("MARK_AGENT", {
        ".codex/agents/a.toml":
          'name="a"\ndescription="MARK_AGENT"\ndeveloper_instructions="x"\n',
      }),
    },
    subagentMemory: absent,
    outputStyles: absent,
    commands: {
      kind: "gap",
      issue: 1428,
      ...seen(
        "MARK_PROMPT",
        { ".codex/prompts/hey.md": "MARK_PROMPT" },
        { prompt: "/hey" },
      ),
    },
    mcp: { kind: "gap", issue: 1425 },
    mods: absent,
    workflows: absent,
    settings: {
      kind: "run",
      mark: "✅",
      ...seen(
        "MARK_ENV",
        {
          ".codex/config.toml":
            '[shell_environment_policy]\nset = { FX = "MARK_ENV" }\n',
        },
        shell("echo $FX"),
      ),
    },
    bin: { kind: "untried", issue: 1428 },
    lsp: absent,
  },
);
