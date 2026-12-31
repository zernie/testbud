/**
 * codexLayout — the OpenAI Codex `PluginLayout`: `.agents/skills` and
 * `.codex/skills` skills, `.codex/config.toml` (TOML) settings/hooks,
 * `AGENTS.md`, `${PLUGIN_ROOT}`.
 * Exported as `testbud/harness/codex` and registered in `src/adapter-registry.ts`.
 *
 * SKILLS LIVE IN TWO FOLDERS. The vendor page
 * (`https://learn.chatgpt.com/docs/build-skills`, fetched 2026-09-21) names one:
 *
 * > Codex scans `.agents/skills` in every directory from your current working
 * > directory up to the repository root.
 *
 * It never mentions `.codex/skills`, and the binary loads that one the same way
 * (see `surfaces` below). `.agents/skills` is listed first because the first
 * project folder is where testbud WRITES a skill (`projectHome`), and a new one
 * belongs in the documented folder.
 *
 * 🔴 KNOWN LIMITATION — WALK-UP IS STILL NOT EXPRESSED, AND NOT BY OVERSIGHT.
 * Codex scans both folders in EVERY directory from the cwd up to the repository
 * root; `PluginLayout` names root-relative dirs, so this descriptor covers only
 * the root's two. A skill in a SUBDIRECTORY's own `.agents/skills` or
 * `.codex/skills` is still invisible.
 *
 * The 2026-09-21 discovery refactor (`src/core/surface-discovery.ts`) did NOT
 * close it, and the reason is the refactor's own bound: discovery looks in the
 * repo root and its depth-1 dot-directories, because an unbounded walk grades
 * vendored third-party trees as the project's own work (#240, measured by the
 * reporter at 53 vendored skills beside 37 real ones). Reaching a subpackage's
 * `.agents/skills` means walking arbitrary directories, which is exactly what
 * that bound refuses, so the gap is a deliberate trade and not a TODO.
 *
 * What it costs in practice: for `testbud audit` AT THE REPO ROOT — the normal
 * invocation — the root IS the whole walk-up chain, so nothing is missed. The
 * gap is a monorepo subpackage keeping its own `.agents/skills`; point testbud
 * at that subdirectory to audit it.
 *
 * `installCodexSkills` (`./install-skills.io.ts`) writes the eval tier's skills to
 * the first of these folders. Firing is matched on `<name>/SKILL.md`, whichever
 * folder the skill is in.
 *
 * Other findings from the prototype (see research/codex-prototype-findings.md):
 * - `.codex/config.toml` holds the settings, the hooks and the MCP servers, so
 *   the layout lists one path under `settings` and `mcpFiles`.
 *
 * 🔴 THE PATHS BELOW ARE DOCUMENTED IN `docs/configuration.md`. Change any of
 * them — `instructionFile`, `surfaces`, `settings` —
 * and that page is wrong until you edit it too. The page marks this symbol with
 * `testbud:symbol`, so RENAMING it turns `testbud lint` red and forces the
 * edit; changing a VALUE in place does not, and nothing today catches that.
 */
import type { PluginLayout } from "../../core/layout.js";
import type { HookSwitchesReader } from "../../entries/harness/kit.js";
import { settingsFiles } from "../../core/layout-lists.js";
import type { InstructionChain } from "../../core/instruction-chain.js";
import { tomlSettingsCodec } from "../../core/settings-codec.js";
import { codexInstructionChain } from "./instruction-chain.js";
import { codexInitRows } from "./init-rows.js";
import { codexLoad } from "./mcp-servers.js";

/** Settings, hooks and MCP servers in one file. */
const CONFIG_FILE = ".codex/config.toml";

const KEYS = ["hooks", "codex_hooks"] as const;

const isTable = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * `[features] hooks = false` in `config.toml` stops every hook, those of
 * `hooks.json` too; `codex_hooks` is its older name and still works (both seen
 * on 0.153.0). `hooks.json` itself holds no switch.
 */
const codexHookSwitches: HookSwitchesReader = ({ path, settings }) => {
  const { features } = settings;
  if (!path.endsWith(".toml") || !isTable(features)) return [];
  const key = KEYS.find((k) => typeof features[k] === "boolean");
  return key === undefined
    ? []
    : [
        {
          reach: "all",
          off: features[key] === false,
          key: `features.${key}`,
        },
      ];
};

/** Each field has its source in `facts.test-support.ts`. */
export const codexLayoutStated = {
  name: "codex",
  surfaces: {
    skill: [
      { dir: ".agents/skills", scope: "project" },
      // Not in the vendor's pages. Codex (0.153.0 and 0.180.0) lists the
      // skills in it as it lists the ones above, grouped ones too
      // (../../loading-oracle.real-agent.test.ts).
      { dir: ".codex/skills", scope: "project" },
    ],
    // No `agent`: Codex `[agents]` is a TOML concurrency table, not a folder.
    // `prompts/` is a guess kept as it was: custom prompts are documented only
    // at `~/.codex/prompts`, which is no repository's.
    command: [{ dir: "prompts", scope: "project" }],
  },
  settings: {
    repo: [{ path: CONFIG_FILE, codec: tomlSettingsCodec }],
  },
  hookFiles: [{ kind: "file", path: ".codex/hooks.json", scope: "project" }],
  experimental_hookSwitches: codexHookSwitches,
  experimental_load: codexLoad,
  // `.mcp.json` is a plugin's: `codexLoad` answers for it.
  mcpFiles: [
    {
      path: CONFIG_FILE,
      codec: tomlSettingsCodec,
      key: ["mcp_servers"],
    },
  ],
  // `config.toml` is the settings, not a manifest.
  manifests: [],
  pluginRootTokens: ["${PLUGIN_ROOT}"],
  initRows: codexInitRows,
  instructionFile: "AGENTS.md",
  // Not `AGENTS.md` or `.agents/`: both are cross-tool standards (agents.md,
  // agentskills.io) that many tools read, so neither says the repository is
  // this harness's.
  owns: { files: ["AGENTS.override.md"], dirs: [".codex"] },
  // A folder's own instruction files: Codex walks from the root down to the
  // working directory and, in each directory, "checks for `AGENTS.override.md`,
  // then `AGENTS.md`" (vendor page quoted in ./instruction-chain.ts). So a
  // nested one loads when a session runs in that folder, and the chain files it
  // as `on-demand`. This dialect declares no per-file cut, so the on-demand
  // size check stays `not-modelled`; the walk feeds the dead-reference check.
  folderInstructionFiles: ["AGENTS.override.md", "AGENTS.md"],
  // Repository skill roots are walked recursively: a SKILL.md directly in the
  // folder up to six directories down, `.`-directories pruned
  // (`codex-rs/ext/skills/src/loader/discovery.rs`; measured on 0.153.0 — see
  // `SkillDiscovery`).
  skillDiscovery: { minDepth: 0, maxDepth: 6, skipHidden: true },
  // ⚠️ `hookScriptsDir: "hooks"` carries over the value the hand-written
  // `intraRefDirs` had. NOTHING in the vendor pages confirms a repo-level
  // `hooks/` directory for Codex; it is kept as it was rather than "aligned"
  // from a guess, the same stance `installCodexSkills` takes above.
  hookScriptsDir: "hooks",
  // The root directory's ONE slot — override, then the committed file, then the
  // names the repo itself declares in `config.toml`. See ./instruction-chain.ts
  // for the vendor wording and for why `"**/AGENTS.md"` was not merely unbounded
  // but wrong about what a root session loads.
  instructionChain(files): InstructionChain {
    return codexInstructionChain(files, {
      instructionFile: codexLayout.instructionFile,
      settingsPaths: settingsFiles(codexLayout).map((f) => f.path),
      parseSettings: (text) => tomlSettingsCodec.parse(text),
    });
  },
} satisfies PluginLayout;

export const codexLayout: PluginLayout = codexLayoutStated;
