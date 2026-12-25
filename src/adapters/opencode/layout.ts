/**
 * opencodeLayout — EXPERIMENTAL, internal-only: where OpenCode keeps its files.
 * NOT exported and NOT registered.
 *
 * Read on 2026-12-24 from opencode.ai/docs (skills, agents, config,
 * mcp-servers, migrate-v1) and from the published `opencode-ai` 1.19.6, which
 * is what `npm install` gives. Where the two differ the published one decides,
 * and the line says so.
 */
import {
  settingsCodecs,
  type ConfigFile,
  type InstructionChain,
  type McpFile,
  type PluginLayout,
} from "../../entries/harness/kit.js";
import { opencodeInstructionChain } from "./instruction-chain.js";

const { jsonc } = settingsCodecs;

/** The config file OpenCode's own `mcp add` creates when there is none. */
const CONFIG_FILE = "opencode.json";

/**
 * OpenCode merges all four, a later one of its order winning; this is the
 * reverse. Note that the first here is not the one OpenCode itself writes:
 * `opencode mcp add` takes the first that EXISTS of `opencode.json`,
 * `opencode.jsonc`, then the same two under `.opencode/`.
 */
const SETTINGS = [
  { path: ".opencode/opencode.jsonc", codec: jsonc },
  { path: ".opencode/opencode.json", codec: jsonc },
  { path: "opencode.jsonc", codec: jsonc },
  { path: CONFIG_FILE, codec: jsonc },
] as const satisfies readonly ConfigFile[];

/**
 * 1.19.6 keeps a server directly under `mcp`. The documentation of the next
 * major has `mcp.servers` and still reads the first form, so this key is right
 * for both; a file in the second form alone is not read here.
 */
const mcpIn = (file: ConfigFile): McpFile => ({ ...file, key: ["mcp"] });

export const opencodeLayout: PluginLayout = {
  name: "opencode",
  // Both spellings are read. Of one name in both, the plural wins: agents and
  // commands are applied in sorted path order, the later one over the earlier,
  // and `agent/` sorts before `agents/`. For skills 1.19.6 loads all files at
  // once and keeps whichever finishes last, so there the order is only ours.
  surfaces: {
    skill: [
      { dir: ".opencode/skills", scope: "project" },
      { dir: ".opencode/skill", scope: "project" },
      { dir: ".agents/skills", scope: "project" },
      // eslint-disable-next-line local/no-harness-names -- OpenCode reads this folder itself; it is a fact about OpenCode.
      { dir: ".claude/skills", scope: "project" },
    ],
    agent: [
      { dir: ".opencode/agents", scope: "project" },
      { dir: ".opencode/agent", scope: "project" },
    ],
    command: [
      { dir: ".opencode/commands", scope: "project" },
      { dir: ".opencode/command", scope: "project" },
    ],
  },
  // `**/SKILL.md`, which the documentation bounds at six folders down.
  skillDiscovery: { minDepth: 0, maxDepth: 6, skipHidden: true },
  settings: { repo: SETTINGS },
  mcpFiles: SETTINGS.map(mcpIn),
  // It has no plugin manifest and no plugin-root token, and its hooks are
  // in-process modules, so there is no hook file and no hook scripts folder.
  manifests: [],
  pluginRootTokens: [],
  instructionFile: "AGENTS.md",
  // Not `AGENTS.md`: the cross-tool standard (agents.md) many tools read.
  owns: { files: [CONFIG_FILE, "opencode.jsonc"], dirs: [".opencode"] },
  instructionChain: (files): InstructionChain =>
    opencodeInstructionChain(files, {
      rootFiles: ["AGENTS.md", "CLAUDE.md", "CONTEXT.md"],
      settings: SETTINGS,
    }),

  // The old fields, each deleted with its last reader.
  manifestPath: CONFIG_FILE,
  settingsPath: CONFIG_FILE,
  legacySettings: jsonc,
  legacySurfaces: {
    skill: ".opencode/skill",
    agent: ".opencode/agent",
    command: ".opencode/command",
  },
  pluginRootToken: "${OPENCODE_PLUGIN_ROOT}",
  mcpConfigFile: CONFIG_FILE,
  mcpManifestKey: "mcp",
};
