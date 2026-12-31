/**
 * codexDialect — EXPERIMENTAL, internal-only. A prototype `HarnessDialect` for
 * OpenAI Codex, built from the mid-2026 research (research/harness-landscape.md)
 * to validate that the format axis actually generalizes beyond Claude Code. NOT
 * exported from `testbud/*` and NOT registered in the adapter registry — it
 * exists to be run through the conformance kit + real Codex-shaped fixtures.
 */
import type { HarnessDialect, McpRunNames } from "../../entries/harness/kit.js";
import { joinedMcpNames } from "../../core/mcp-names.js";
import { codexSkillListing } from "./skill-listing.js";

/** With the facts a charge rests on, which a registered adapter has to state. */
type CodexDialect = HarnessDialect & {
  /** Its layout reads no subagents: `agent-files.real-agent.test.ts` has what one needs. */
  readonly experimental_agentFiles: undefined;
  readonly experimental_mcpRunNames: McpRunNames;
};

/** Each field has its source in `facts.test-support.ts`. */
export const codexDialectStated = {
  name: "codex",
  // Codex model-facing tools (shell/exec, file edits, plan, web), + MCP tools.
  builtinAgentTools: ["shell", "apply_patch", "update_plan", "web_search"],
  // All four act: `shell` runs any command, `apply_patch` writes files,
  // `web_search` reaches the network, `update_plan` writes session state (as
  // Claude Code's `TodoWrite` does). Without this list every one of them read
  // as read-only, so a `pure` Codex unit could hold a shell.
  sideEffectingTools: ["shell", "apply_patch", "update_plan", "web_search"],
  // `shell` is the one whose effect its name cannot bound.
  unboundedTools: ["shell"],
  // No documented "never available to a subagent" set yet — left empty.
  neverAvailableTools: [],
  mcpTool: joinedMcpNames("mcp__", "__"),
  // Codex hooks (near-1:1 with Claude Code) + its extras.
  hookEvents: [
    "SessionStart",
    "SubagentStart",
    "SubagentStop",
    "PreToolUse",
    "PostToolUse",
    "PermissionRequest",
    "PreCompact",
    "PostCompact",
    "UserPromptSubmit",
    "Stop",
  ],
  // 🔴 TRUNCATES, SILENTLY — the asymmetry that makes `onExceed` worth carrying.
  // Codex's own source: "Maximum number of bytes of the documentation that will
  // be embedded. Larger files are *silently truncated*" (openai/codex#7138,
  // CLOSED AS NOT PLANNED — standing behaviour, not a bug in flight). Default
  // `project_doc_max_bytes` is 32 * 1024. Over budget on Claude Code costs
  // money; over budget here means some of your rules DO NOT EXIST for the model
  // and nothing in the session says which.
  //
  // BYTES, not chars: the two diverge on any non-ASCII instruction file, and
  // this is the unit Codex actually counts.
  instructionBudget: {
    unit: "bytes",
    limit: 32768,
    onExceed: "truncates",
    capturedFrom:
      "codex config project_doc_max_bytes default 32 * 1024; truncation quoted in openai/codex#7138",
  },
  // 🔴 `alwaysLoaded: ["AGENTS.md", "**/AGENTS.md"]` USED TO STAND HERE, and it
  // was wrong twice over: the core expanded that second glob by walking the
  // whole repository (an adapter choosing what the domain reads), and the set it
  // produced is not what a root session loads — Codex takes AT MOST ONE FILE PER
  // DIRECTORY along root→cwd, so at the root it is one file. A monorepo with
  // twelve package-level AGENTS.md files was told it was 12x over a budget no
  // session approaches. Which files load is now `codexLayout.instructionChain`.
  // The session-start skill listing — part of the always-loaded context, counted in
  // the same bytes as the instructions; see ./skill-listing.ts.
  skillListing: codexSkillListing,
  instructionTargets: ["AGENTS.md"],
  // Codex SKILL.md frontmatter is name + description ONLY — the richer keys
  // (disable-model-invocation, argument-hint, disallowed-tools, …) are not part
  // of its format, so the compiler omits them instead of writing inert noise.
  skillFrontmatterKeys: ["name", "description"],
  // No leniency is proven for Codex, so a SKILL.md block a strict YAML parser
  // rejects is read as dropped: the answer that never claims a field is read
  // when it may not be.
  experimental_frontmatterLoad: { kind: "strict" },
  // Held to the real program by `skill-load.real-agent.test.ts`.
  experimental_skillLoad: {
    byGap: {
      "no-header": "left-out",
      "no-description": "left-out",
      "null-description": "left-out",
      "empty-description": "left-out",
      "blank-description": "left-out",
      "date-description": "listed",
      "non-text-description": "listed",
    },
    capturedFrom:
      "codex debug prompt-input, codex-cli 0.153.0 and 0.180.0, 2026-12-28",
  },
  // A plugin's server keeps its own name. Held to the real program by
  // `mcp-run-names.real-agent.test.ts`.
  experimental_mcpRunNames: {
    pluginServer: ({ server }) => server,
    inToolName: (server) => server.replaceAll(/\W/g, "_"),
    capturedFrom:
      "the servers a session's hooks reach, codex-cli 0.153.0 and 0.180.0, 2026-12-29",
  },
  // What each event's matcher selects (#1124). `SessionStart` matches the
  // start source, the compaction events the trigger. Codex has no `Setup` event. Left out, so not judged: the
  // subagent events (an agent type) and the events that ignore the matcher.
  // `SessionEnd` (only `other`) is left out too: it is not in `hookEvents`.
  // developers.openai.com/codex/hooks § Matcher patterns, read 2026-12-09.
  experimental_hookMatcherSubjects: {
    events: {
      PreToolUse: { kind: "tool-name" },
      PermissionRequest: { kind: "tool-name" },
      PostToolUse: { kind: "tool-name" },
      SessionStart: {
        kind: "source",
        values: ["startup", "resume", "clear", "compact", "fork"],
      },
      PreCompact: { kind: "source", values: ["manual", "auto"] },
      PostCompact: { kind: "source", values: ["manual", "auto"] },
    },
    // Live on codex-cli 0.153.0, 2026-12-27, with a `.*` control in every run:
    // `Bas` did not fire on a shell call and `x-|as` did, so only words and `|`
    // are a list of names. `Write, Bash` and ` Bash ` did not fire, `Bash\>`
    // and `Bas(h/**)` did (Rust syntax). MCP tools `a.b`, `c:d`, `e/f`, `g h`
    // and `ok-1` of the server `my-srv` reached the hook as `mcp__my_srv__a_b`, ….
    toolNames: {
      readMatcher: (matcher) =>
        /^[\w|]*$/.test(matcher)
          ? { kind: "names", names: matcher.split("|") }
          : { kind: "pattern", source: matcher, syntax: "rust" },
      nameHolds: (character) => /[\w-]/.test(character),
      // The shell is `Bash` to a hook, whatever the model calls it (#1021).
      builtin: ["Bash", "apply_patch", "update_plan", "spawn_agent"],
      aliases: ["Edit", "Write", "Agent"],
    },
    capturedFrom:
      "developers.openai.com/codex/hooks § Matcher patterns, read 2026-12-09; toolNames probed live on codex-cli 0.153.0, 2026-12-27",
  },
  experimental_agentFiles: undefined,
} satisfies CodexDialect;

export const codexDialect: CodexDialect = codexDialectStated;
