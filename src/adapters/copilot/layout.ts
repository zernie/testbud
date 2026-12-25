/**
 * copilotLayout — EXPERIMENTAL, internal-only: where GitHub Copilot CLI keeps
 * its files. NOT exported and NOT registered.
 *
 * Read on 2026-12-24 from docs.github.com/copilot/reference: the CLI command,
 * plugin and configuration-directory references, the hooks reference and the
 * custom agents configuration. It models the CLI: the editor's own
 * `.github/prompts/` and `.vscode/mcp.json` are not read by it.
 */
import {
  settingsCodecs,
  type FileFolder,
  type PluginLayout,
} from "../../entries/harness/kit.js";
import { copilotDialect } from "./dialect.js";
import { copilotInstructionChain } from "./instruction-chain.js";
import { SHARED } from "./shared-paths.js";

const { json, jsonc } = settingsCodecs;

const INSTRUCTIONS = ".github/copilot-instructions.md";
const SETTINGS = ".github/copilot/settings.json";

const RULES = [
  {
    dir: ".github/instructions",
    scope: "project",
    suffix: ".instructions.md",
  },
  { dir: SHARED.rules, scope: "project" },
] as const satisfies readonly FileFolder[];

/**
 * The fields the lists below replace. Each goes with its last reader, and this
 * object with the last of them.
 */
const OLD_FIELDS = {
  manifestPath: ".github/plugin/plugin.json",
  settingsPath: SETTINGS,
  legacySettings: json,
  legacySurfaces: {
    skill: ".github/skills",
    agent: ".github/agents",
    command: SHARED.commands,
  },
  rulesDir: ".github/instructions",
  settingsLocalInfix: "local",
  pluginRootToken: copilotDialect.pluginRootToken,
  mcpConfigFile: ".github/mcp.json",
  mcpManifestKey: "mcpServers",
};

export const copilotLayout = {
  ...OLD_FIELDS,
  name: "copilot",
  surfaces: {
    skill: [
      { dir: ".github/skills", scope: "project" },
      { dir: ".agents/skills", scope: "project" },
      { dir: SHARED.skills, scope: "project" },
      { dir: "skills", scope: "plugin" },
    ],
    // `.md`, not `.agent.md`: the CLI loads a file with either ending.
    agent: [
      { dir: ".github/agents", scope: "project" },
      { dir: SHARED.agents, scope: "project" },
      { dir: "agents", scope: "plugin", suffix: ".agent.md" },
    ],
    command: [{ dir: SHARED.commands, scope: "project" }],
  },
  rules: RULES,
  settings: {
    repo: [
      { path: SETTINGS, codec: json },
      { path: SHARED.settings, codec: json },
    ],
    local: [
      { path: ".github/copilot/settings.local.json", codec: json },
      { path: SHARED.localSettings, codec: json },
    ],
  },
  hookFiles: [
    { kind: "folder", dir: ".github/hooks", suffix: ".json", scope: "project" },
    { kind: "file", path: "hooks.json", scope: "plugin" },
    { kind: "file", path: "hooks/hooks.json", scope: "plugin" },
  ],
  // Which of the two wins a name both declare is not documented.
  mcpFiles: [
    { path: ".mcp.json", codec: jsonc, key: ["mcpServers"] },
    { path: ".github/mcp.json", codec: jsonc, key: ["mcpServers"] },
  ],
  manifests: [
    { path: ".plugin/plugin.json", codec: json },
    { path: "plugin.json", codec: json },
    { path: ".github/plugin/plugin.json", codec: json },
    { path: SHARED.manifest, codec: json },
  ],
  marketplaces: [
    "marketplace.json",
    ".plugin/marketplace.json",
    ".github/plugin/marketplace.json",
    SHARED.marketplace,
  ],
  pluginRootTokens: [
    "${PLUGIN_ROOT}",
    "${COPILOT_PLUGIN_ROOT}",
    SHARED.rootToken,
  ],
  lspServers: {
    manifestKey: "lspServers",
    files: ["lsp.json", ".github/lsp.json"],
    configFile: "lsp.json",
  },
  instructionFile: INSTRUCTIONS,
  // Never `.github` itself: workflows and issue templates live there.
  owns: {
    files: [INSTRUCTIONS, ".github/mcp.json", ".github/lsp.json"],
    dirs: [
      ".github/copilot",
      ".github/skills",
      ".github/agents",
      ".github/instructions",
      ".github/hooks",
    ],
  },
  instructionChain: (files: Readonly<Record<string, string>>) =>
    copilotInstructionChain(files, {
      rootFiles: copilotDialect.instructionTargets,
      rules: RULES,
    }),
} satisfies PluginLayout;
