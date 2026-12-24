/**
 * What a test on Claude Code really covers, surface by surface: each file is
 * written into a throwaway project or plugin, the real `claude` runs against a
 * scripted model, and the text must come back in the trace. It holds the
 * "Claude Code: test" column of `docs/harness-testing.md`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { afterAll } from "vitest";

import { cleanupTmpDir, makeTmpDir } from "../../core/test-utils.js";
import { runHarnessTest } from "../../entries/index.js";
import { describeSurfaces } from "../../testing/surface-matrix.test-support.js";
import { claudeCode, type ClaudeCodeOptions } from "./harness.js";
import { claudeCodeRuntime } from "./runtime.js";

type Spec = Parameters<typeof runHarnessTest>[1];
type Files = Readonly<Record<string, string>>;
type Turns = Spec["model"];
interface RunSetup extends Partial<Spec> {
  readonly options?: ClaudeCodeOptions;
}

const DONE: Turns = [{ text: "ok" }];
const calls = (tool: string, input: Record<string, unknown>): Turns => [
  { tool, input },
  { text: "ok" },
];
const bash = (command: string): Turns => calls("Bash", { command });

const tmp = makeTmpDir("surfaces");
afterAll(() => {
  cleanupTmpDir(tmp);
});

/** A plugin directory with `files`, for the extensions of one run. */
function plugin(name: string, files: Files): Partial<Spec> {
  const dir = join(tmp, name);
  const all = {
    ".claude-plugin/plugin.json": JSON.stringify({ name, version: "0.1.0" }),
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text, { mode: 0o755 });
  }
  return { extensions: [{ kind: "plugin", dir }] };
}

const runs = (
  shows: string,
  files: Files,
  { options, ...spec }: RunSetup = {},
) => ({
  kind: "run" as const,
  shows,
  run: () =>
    runHarnessTest(claudeCode(options), {
      project: { files },
      prompt: "hi",
      model: DONE,
      timeoutMs: 100_000,
      ...spec,
    }),
});
const proves = (...args: Parameters<typeof runs>) => ({
  ...runs(...args),
  mark: "✅" as const,
});

/** The smallest MCP server there is: one tool, one answer. */
const MCP_SERVER = `
const say = (id, result) => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === "initialize")
    return say(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fx", version: "1" } });
  if (method === "tools/list")
    return say(id, { tools: [{ name: "ping", description: "d", inputSchema: { type: "object", properties: {} } }] });
  say(id, { content: [{ type: "text", text: "MARK_MCP" }] });
});`;

const MOD = `
export const register = (on) => {
  on("tool.call", { tool: "Bash" }, () => ({ deny: "MARK_MOD" }));
};`;

const denyOn = (matcher: string, says: string): Files => ({
  "deny.sh": `echo ${says} >&2; exit 2`,
  ".claude/settings.json": JSON.stringify({
    hooks: {
      PreToolUse: [
        { matcher, hooks: [{ type: "command", command: "sh deny.sh" }] },
      ],
    },
  }),
});

describeSurfaces(
  { title: "Claude Code", binary: claudeCodeRuntime.agentBinary },
  {
    hooks: proves("MARK_HOOK", denyOn("Bash", "MARK_HOOK"), {
      model: bash("echo hi"),
    }),
    // The hook prints nothing, so the text can only come from its reported event.
    editHooks: proves(
      "PostToolUse:Write",
      {
        ".claude/settings.json": JSON.stringify({
          hooks: {
            PostToolUse: [
              {
                matcher: "Write",
                hooks: [{ type: "command", command: "true" }],
              },
            ],
          },
        }),
      },
      {
        model: calls("Write", { file_path: "x.txt", content: "x" }),
        options: { allowedTools: ["Write"] },
      },
    ),
    quietHooks: {
      kind: "file",
      mark: "n/a",
      file: "src/adapters/claude-code/hook-delivery.test.ts",
    },
    instructions: proves("MARK_ROOT", { "CLAUDE.md": "MARK_ROOT" }),
    folderInstructions: proves(
      "MARK_FOLDER",
      { "a/CLAUDE.md": "MARK_FOLDER", "a/x.ts": "1" },
      { model: calls("Read", { file_path: "a/x.ts" }) },
    ),
    scopedRules: proves(
      "MARK_RULE",
      {
        "a/x.ts": "1",
        ".claude/rules/r.md": '---\npaths: ["a/**"]\n---\nMARK_RULE',
      },
      { model: calls("Read", { file_path: "a/x.ts" }) },
    ),
    skills: {
      kind: "file",
      mark: "✅",
      file: "src/adapters/claude-code/skill-listing-delivery.test.ts",
    },
    subagents: {
      kind: "file",
      mark: "🟡",
      file: "src/subagent-delivery.test.ts",
    },
    subagentMemory: proves(
      "MARK_MEMORY",
      {
        ".claude/agents/a.md":
          "---\nname: a\ndescription: d\nmemory: project\n---\nBody",
        ".claude/agent-memory/a/MEMORY.md": "MARK_MEMORY",
      },
      {
        model: [
          {
            tool: "Agent",
            input: {
              subagent_type: "a",
              description: "d",
              prompt: "go",
              run_in_background: false,
            },
          },
          { text: "sub" },
          { text: "ok" },
        ],
      },
    ),
    outputStyles: {
      kind: "file",
      mark: "✅",
      file: "src/adapters/claude-code/harness-output-style.test.ts",
    },
    commands: proves(
      "MARK_COMMAND with args",
      { ".claude/commands/hey.md": "MARK_COMMAND $ARGUMENTS" },
      { prompt: "/hey with args" },
    ),
    mcp: proves(
      "MARK_MCP",
      {},
      {
        ...plugin("mp", {
          "server.cjs": MCP_SERVER,
          ".mcp.json": JSON.stringify({
            mcpServers: {
              fx: {
                command: "node",
                args: ["${CLAUDE_PLUGIN_ROOT}/server.cjs"],
              },
            },
          }),
        }),

        model: calls("mcp__plugin_mp_fx__ping", {}),
        options: { allowedTools: ["mcp__plugin_mp_fx__ping"] },
      },
    ),
    mods: {
      ...proves(
        "MARK_MOD",
        {},
        {
          ...plugin("guard", {
            "hooks/hooks.json": JSON.stringify({ modules: ["./register.ts"] }),
            "hooks/register.ts": MOD,
          }),
          model: bash("echo hi"),
        },
      ),
      // Measured: 2.1.285 ignores `modules`, 2.1.286 loads it.
      since: "2.1.286",
    },
    // It starts; what it returns arrives later, and no check reads it.
    workflows: {
      ...runs(
        "MARK_WORKFLOW",
        {
          ".claude/workflows/w.js":
            "export const meta = { name: 'w', description: 'MARK_WORKFLOW' }\nreturn 1",
        },
        {
          model: [...calls("Workflow", { name: "w" }), { text: "ok" }],
          options: { allowedTools: ["Workflow"] },
        },
      ),
      mark: "🟡",
    },
    settings: proves(
      "MARK_ENV",
      { ".claude/settings.json": JSON.stringify({ env: { FX: "MARK_ENV" } }) },
      { model: bash("echo $FX") },
    ),
    bin: proves(
      "MARK_BIN",
      {},
      {
        ...plugin("bp", { "bin/fxbin": "#!/bin/sh\necho MARK_BIN\n" }),
        model: bash(
          'fxbin; echo "rc=$?"; echo "PATH=$PATH"; echo "SHELL=$SHELL"; type -a fxbin; IFS=:; for p in $PATH; do case "$p" in *bp*) echo "[$p]"; ls -la "$p"; "$p/fxbin"; echo "direct=$?";; esac; done',
        ),
      },
    ),
    lsp: { kind: "untried", issue: 1430 },
  },
);
