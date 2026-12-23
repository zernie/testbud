/**
 * The parts of a plugin dir a Codex run would drop, refused before the run
 * by its install (`./install-skills.io.ts`).
 *
 * A Codex run installs only a plugin's skills, each with its whole folder:
 * it has no plugin concept, so hooks, subagents,
 * commands and MCP servers have nowhere to go. Running anyway would measure a
 * plugin that is not the one the eval names, and its lock would record the
 * whole plugin. So a plugin dir holding one of those parts is refused.
 *
 * What it covers: the part directories and the MCP file at the plugin root.
 * What it cannot see: a part declared inline in the plugin's manifest rather
 * than as a file.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

/** The plugin-root entries a Codex run has nowhere to install. */
const DROPPED = ["hooks", "agents", "commands", ".mcp.json"] as const;

/** The entries of `pluginDir` a Codex run would drop. */
export function codexDroppedParts(pluginDir: string): readonly string[] {
  return DROPPED.filter((part) => existsSync(join(pluginDir, part)));
}
