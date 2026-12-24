/**
 * The agent tools testbud knows by name and does not support yet, and where
 * each keeps its files: the ONE list. `audit` and `lint` say from it what they
 * did not check, and `init` which other tools a repository uses. Registering an
 * adapter for a tool deletes its row here (`unsupported-tools.test.ts` fails on
 * a path a registered harness owns).
 *
 * A row makes a report quieter, never louder: a file listed here is "not
 * checked", and a folder no row names is still reported as unread. So a stale
 * row can only leave a file in the second group.
 *
 * Paths are the ones each tool documents. Two were not on the pages read on
 * 2026-12-24 and are kept from older ones: `.cursor/commands` and
 * `.windsurf/workflows`.
 *
 * A row names only files that belong to that ONE tool. A path several tools
 * read (`AGENTS.md`, anything in `.agents/`) names nobody, so it is in no row,
 * even when a tool documents it: Antigravity also reads `.agents/rules`. A tool
 * that reads only shared files has no row, nor has one that only starts other
 * agents.
 */
import type { OtherTool } from "./core/other-tool.js";

export const UNSUPPORTED_TOOLS: readonly OtherTool[] = [
  {
    // Its docs name the plural folders; the singular ones are older names.
    name: "OpenCode",
    files: ["opencode.json", "opencode.jsonc"],
    dirs: [
      { dir: ".opencode/skills", suffix: "/SKILL.md" },
      { dir: ".opencode/skill", suffix: "/SKILL.md" },
      { dir: ".opencode/agents", suffix: ".md" },
      { dir: ".opencode/agent", suffix: ".md" },
      { dir: ".opencode/commands", suffix: ".md" },
      { dir: ".opencode/command", suffix: ".md" },
    ],
  },
  {
    name: "GitHub Copilot",
    files: [".github/copilot-instructions.md"],
    dirs: [
      { dir: ".github/instructions", suffix: ".instructions.md" },
      { dir: ".github/agents", suffix: ".md" },
      { dir: ".github/skills", suffix: "/SKILL.md" },
      { dir: ".github/prompts", suffix: ".prompt.md" },
    ],
  },
  {
    name: "Cursor",
    files: [".cursorrules"],
    dirs: [
      { dir: ".cursor/rules", suffix: ".mdc" },
      { dir: ".cursor/agents", suffix: ".md" },
      { dir: ".cursor/skills", suffix: "/SKILL.md" },
      { dir: ".cursor/commands", suffix: ".md" },
    ],
  },
  {
    name: "Gemini CLI",
    files: ["GEMINI.md"],
    dirs: [
      { dir: ".gemini/agents", suffix: ".md" },
      { dir: ".gemini/skills", suffix: "/SKILL.md" },
      { dir: ".gemini/commands", suffix: ".toml" },
    ],
  },
  {
    name: "Windsurf",
    files: [".windsurfrules"],
    dirs: [
      { dir: ".windsurf/rules", suffix: ".md" },
      { dir: ".windsurf/skills", suffix: "/SKILL.md" },
      { dir: ".windsurf/workflows", suffix: ".md" },
    ],
  },
  {
    name: "Devin",
    files: [],
    dirs: [
      { dir: ".devin/rules", suffix: ".md" },
      { dir: ".devin/skills", suffix: "/SKILL.md" },
    ],
  },
  {
    name: "JetBrains Junie",
    files: [".junie/guidelines.md", ".junie/AGENTS.md", ".junie/playbook.md"],
    dirs: [
      { dir: ".junie/guidelines", suffix: ".md" },
      { dir: ".junie/rules", suffix: ".md" },
      { dir: ".junie/skills", suffix: "/SKILL.md" },
      { dir: ".junie/agents", suffix: ".md" },
      { dir: ".junie/commands", suffix: ".md" },
    ],
  },
  {
    name: "JetBrains AI Assistant",
    files: [],
    dirs: [{ dir: ".aiassistant/rules", suffix: ".md" }],
  },
  {
    name: "Google Antigravity",
    files: [],
    dirs: [
      { dir: ".agent/rules", suffix: ".md" },
      { dir: ".agent/skills", suffix: "/SKILL.md" },
    ],
  },
  {
    name: "Kiro",
    files: [],
    dirs: [
      { dir: ".kiro/steering", suffix: ".md" },
      { dir: ".kiro/skills", suffix: "/SKILL.md" },
      { dir: ".kiro/agents", suffix: ".md" },
      { dir: ".kiro/agents", suffix: ".json" },
    ],
  },
  {
    name: "Amazon Q Developer",
    files: [],
    dirs: [{ dir: ".amazonq/rules", suffix: ".md" }],
  },
  {
    name: "Cline",
    // One file, or a folder of them.
    files: [".clinerules"],
    dirs: [
      { dir: ".clinerules", suffix: ".md" },
      { dir: ".cline/rules", suffix: ".md" },
      { dir: ".cline/skills", suffix: "/SKILL.md" },
    ],
  },
  {
    name: "Roo Code",
    files: [".roorules"],
    dirs: [
      { dir: ".roo/rules", suffix: ".md" },
      { dir: ".roo/skills", suffix: "/SKILL.md" },
      { dir: ".roo/commands", suffix: ".md" },
    ],
  },
  {
    name: "Kilo Code",
    files: [],
    dirs: [
      { dir: ".kilo/rules", suffix: ".md" },
      { dir: ".kilo/skills", suffix: "/SKILL.md" },
      { dir: ".kilo/agents", suffix: ".md" },
      { dir: ".kilo/commands", suffix: ".md" },
      { dir: ".kilocode/rules", suffix: ".md" },
      { dir: ".kilocode/workflows", suffix: ".md" },
    ],
  },
  {
    name: "Augment Code",
    files: [".augment-guidelines"],
    dirs: [
      { dir: ".augment/rules", suffix: ".md" },
      { dir: ".augment/rules", suffix: ".mdx" },
      { dir: ".augment/skills", suffix: "/SKILL.md" },
    ],
  },
  {
    name: "Continue",
    files: [],
    dirs: [
      { dir: ".continue/rules", suffix: ".md" },
      { dir: ".continue/skills", suffix: "/SKILL.md" },
    ],
  },
  {
    name: "Factory Droid",
    files: [],
    dirs: [
      { dir: ".factory/skills", suffix: "/SKILL.md" },
      { dir: ".factory/droids", suffix: ".md" },
      { dir: ".factory/commands", suffix: ".md" },
    ],
  },
  {
    name: "Qwen Code",
    files: ["QWEN.md"],
    dirs: [
      { dir: ".qwen/skills", suffix: "/SKILL.md" },
      { dir: ".qwen/agents", suffix: ".md" },
      { dir: ".qwen/commands", suffix: ".md" },
    ],
  },
  {
    name: "Trae",
    files: [],
    dirs: [
      { dir: ".trae/rules", suffix: ".md" },
      { dir: ".trae/skills", suffix: "/SKILL.md" },
    ],
  },
  {
    name: "Warp",
    files: ["WARP.md"],
    dirs: [{ dir: ".warp/skills", suffix: "/SKILL.md" }],
  },
];
