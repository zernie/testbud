/**
 * claudeCodeLayout — the Claude Code plugin/repo layout (the `PluginLayout`
 * port's reference implementation). `loadPlugin` defaults to it; a Codex adapter
 * defines a sibling `codexLayout` and passes it to the same loader.
 * 🔴 THE PATHS BELOW ARE DOCUMENTED IN `docs/configuration.md`. Change any of
 * them — `instructionFile`, `surfaces`, `rules`, `settings` —
 * and that page is wrong until you edit it too. The page marks this symbol with
 * `testbud:symbol`, so RENAMING it turns `testbud lint` red and forces the
 * edit; changing a VALUE in place does not, and nothing today catches that.
 */
import type { PluginLayout } from "../../core/layout.js";
import type { HookSwitchesReader } from "../../entries/harness/kit.js";
import {
  folderRuleFileRe,
  ruleFileRe,
  settingsFiles,
} from "../../core/layout-lists.js";
import type { InstructionChain } from "../../core/instruction-chain.js";
import { jsonSettingsCodec } from "../../core/settings-codec.js";
import {
  claudeCodeInstructionChain,
  redirectTargets,
} from "./instruction-chain.js";
import { claudeCodeOutputStyles } from "./output-style.js";
import { claudeCodeInitRows } from "./init-rows.js";
import { claudeCodeLoad } from "./plugin-folders.js";
import { enabledPluginsIn } from "./enabled-plugins.js";

/** The committed settings of a project. */
const PROJECT_SETTINGS = {
  path: ".claude/settings.json",
  codec: jsonSettingsCodec,
};

const KEY = "disableAllHooks";

/**
 * `disableAllHooks` in any settings file stops every hook of the project
 * (code.claude.com/docs/en/hooks, "Disable or remove hooks"); `false` in the
 * file that wins starts them again.
 */
const claudeCodeHookSwitches: HookSwitchesReader = ({ settings }) => {
  const value = settings[KEY];
  return typeof value === "boolean"
    ? [{ reach: "all", off: value, key: KEY }]
    : [];
};

/** Each field has its source in `facts.test-support.ts`. */
export const claudeCodeLayoutStated = {
  name: "claude-code",
  // Both homes of each surface: a repository's own `.claude/`, and the root of
  // a published plugin. Claude Code reads both, in two namespaces.
  surfaces: {
    skill: [
      { dir: ".claude/skills", scope: "project" },
      { dir: "skills", scope: "plugin" },
    ],
    agent: [
      { dir: ".claude/agents", scope: "project" },
      { dir: "agents", scope: "plugin" },
    ],
    command: [
      { dir: ".claude/commands", scope: "project" },
      { dir: "commands", scope: "plugin" },
    ],
  },
  // A skill in a group (`.claude/skills/<group>/<name>/`, or a plugin's
  // `skills/<group>/<name>/` its manifest does not name) never loads, seen on
  // 2.1.187 and 2.1.358, so it is reported and not graded.
  // The root folders count only in a plugin.
  experimental_load: claudeCodeLoad,
  // One home: Claude Code reads no `rules/` at a repository's or a plugin's root.
  rules: [{ dir: ".claude/rules", scope: "project" }],
  settings: {
    repo: [PROJECT_SETTINGS],
    // The per-machine layer, gitignored by `init`.
    local: [{ path: ".claude/settings.local.json", codec: jsonSettingsCodec }],
  },
  hookFiles: [{ kind: "file", path: "hooks/hooks.json", scope: "plugin" }],
  // The manifest first: it wins a name `.mcp.json` declares too, as it did
  // when testbud read it last and let the last one win.
  mcpFiles: [
    {
      path: ".claude-plugin/plugin.json",
      codec: jsonSettingsCodec,
      key: ["mcpServers"],
    },
    { path: ".mcp.json", codec: jsonSettingsCodec, key: ["mcpServers"] },
  ],
  manifests: [{ path: ".claude-plugin/plugin.json", codec: jsonSettingsCodec }],
  pluginRootTokens: ["${CLAUDE_PLUGIN_ROOT}"],
  marketplaces: [".claude-plugin/marketplace.json"],
  experimental_enabledPlugins: enabledPluginsIn(PROJECT_SETTINGS),
  experimental_hookSwitches: claudeCodeHookSwitches,
  instructionFile: "CLAUDE.md",
  owns: { files: ["CLAUDE.md"], dirs: [".claude", ".claude-plugin"] },
  // A folder's own instruction files, loaded the first time the agent reads a
  // file there (`takeSubdirectories` in ./instruction-chain.ts names the first
  // two). `.claude/CLAUDE.md` is listed so the walk reads it: its presence keeps
  // the folder's `AGENTS.md` from loading (`folderSuperseder`).
  folderInstructionFiles: ["CLAUDE.md", "AGENTS.md", ".claude/CLAUDE.md"],
  // The `plugin.json` keys that list surface paths, and how each combines with
  // its default directory (code.claude.com/docs/en/plugins-reference, "Path
  // rules"): `agents` and `commands` REPLACE `agents/`/`commands/`, `skills`
  // ADDS to `skills/`. `agents` takes `.md` files only, `skills` directories
  // only, `commands` either, or an object of name → `{source}`/`{content}`.
  manifestSurfaces: {
    agent: { key: "agents", combine: "replaces", entries: "file" },
    command: {
      key: "commands",
      combine: "replaces",
      entries: "file-or-dir",
      namedObject: true,
    },
    skill: {
      key: "skills",
      combine: "adds",
      entries: "dir",
      entryMarker: "SKILL.md",
    },
  },
  // `lspServers` in `plugin.json` merges with `.lsp.json` at the plugin root
  // (plugins-reference, "Path rules": "Merges").
  lspServers: {
    manifestKey: "lspServers",
    files: [".lsp.json"],
  },
  // `.claude/output-styles/**/*.md` — see output-style.ts for how a style is named and selected.
  outputStyles: claudeCodeOutputStyles,
  // Plugin hook SCRIPTS (`hooks/*.sh`), distinct from where hooks are
  // REGISTERED (`hooks/hooks.json`, `.claude/settings.json`).
  hookScriptsDir: "hooks",
  // Both names Claude Code uses for the project root (mirrors the
  // `NON_PLUGIN_VARS` set in plugin-loader.ts).
  projectRootTokens: ["${CLAUDE_PROJECT_DIR}", "${CLAUDE_PROJECT}"],
  // A handler's `onFailure: "block" | "continue"` says what a FAILED hook does
  // to its action (code.claude.com/docs/en/hooks, "Block the action when a hook
  // fails"; Claude Code v2.1.295+). So a compiled line ends in no `|| exit N`.
  hookFailureWiring: "handler-field",
  initRows: claudeCodeInitRows,
  // What a repo-root session LOADS, and why each remaining candidate does not —
  // see ./instruction-chain.ts for the vendor quotes behind every branch. The
  // regexes and paths handed over are DERIVED from the fields above, so moving
  // `rules` or `settings` moves the chain with it.
  // Claude Code follows `@` imports, so a file of nothing but them is a pointer.
  experimental_redirectTargets: redirectTargets,
  instructionChain(files): InstructionChain {
    return claudeCodeInstructionChain(files, {
      instructionFile: claudeCodeLayout.instructionFile,
      projectDir: ".claude",
      settingsSources: settingsFiles(claudeCodeLayout),
      parseSettings: (text) => jsonSettingsCodec.parse(text),
      // ANCHORED to `.claude/rules`, not to any path segment spelled `rules`
      // — see `ruleFileRe`. `??` is safe here and not a silent default: this
      // layout declares `rules`, and a layout that did not would want no
      // rule matcher at all rather than one matching nothing.
      ruleRe: ruleFileRe(claudeCodeLayout) ?? /(?!)/,
      folderRuleRe: folderRuleFileRe(claudeCodeLayout) ?? /(?!)/,
    });
  },
} satisfies PluginLayout;

export const claudeCodeLayout: PluginLayout = claudeCodeLayoutStated;
