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
 */
import type { OtherTool } from "./core/other-tool.js";

export const UNSUPPORTED_TOOLS: readonly OtherTool[] = [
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
];
