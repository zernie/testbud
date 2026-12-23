/**
 * The parts of a plugin dir a Codex run would drop, refused before the run.
 *
 * A Codex run installs only a plugin's skills, each with its whole folder
 * (`./install-skills.io.ts`): it has no plugin concept, so hooks, subagents,
 * commands and MCP servers have nowhere to go. Running anyway would measure a
 * plugin that is not the one the eval names, and its lock would record the
 * whole plugin. So a plugin dir holding one of those parts is refused, the
 * way an `effort` is.
 *
 * What it covers: the part directories and the MCP file at the plugin root.
 * What it cannot see: a part declared inline in the plugin's manifest rather
 * than as a file.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { experimental_setupFailure as setupFailure } from "../../entries/harness/kit.js";

/** The plugin-root entries a Codex run has nowhere to install. */
const DROPPED = ["hooks", "agents", "commands", ".mcp.json"] as const;

/** The entries of `pluginDir` a Codex run would drop. */
export function codexDroppedParts(pluginDir: string): readonly string[] {
  return DROPPED.filter((part) => existsSync(join(pluginDir, part)));
}

/** Refuse a run whose plugin dirs hold a part Codex would drop. */
export function refuseCodexPluginParts(pluginDirs: readonly string[]): void {
  const dropped = pluginDirs
    .map((dir) => ({ dir, parts: codexDroppedParts(dir) }))
    .find((d) => d.parts.length > 0);
  if (dropped === undefined) return;
  // A setup failure: every trial would be refused the same way.
  throw setupFailure(
    `plugin ${JSON.stringify(dropped.dir)} holds ${dropped.parts.join(", ")}, ` +
      `which the Codex adapter cannot install: a Codex run gets only the ` +
      `plugin's skills, so the run would not be the plugin the eval names. ` +
      `Run this eval on a harness that loads the whole plugin, or point it at ` +
      `a dir that holds only skills (\`skillsDir\`).`,
  );
}
