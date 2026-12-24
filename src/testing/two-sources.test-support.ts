/**
 * Two files of one harness that say the same KIND of thing (hooks, MCP
 * servers), so a test can pin which file the readers take it from.
 */
import type { PluginLayout } from "../core/layout.js";

/** Repo-relative path to text. */
type Files = Readonly<Record<string, string>>;

/** One event's hook block, running `command`. */
const hookOn = (event: string, command: string): object => ({
  [event]: [{ matcher: "Bash", hooks: [{ type: "command", command }] }],
});

/**
 * Hooks in BOTH files a harness reads them from: its own hooks file, and its
 * settings, where one event name is misspelled.
 */
export function twoHookFiles(layout: PluginLayout): Files {
  const own = layout.hooksConventionPath;
  if (own === undefined) throw new Error(`${layout.name} names no hooks file`);
  return {
    [own]: JSON.stringify({
      hooks: hookOn("PostToolUse", "echo from-hooks-file"),
    }),
    [layout.settingsPath]: layout.legacySettings.render({
      hooks: {
        ...hookOn("PreToolUse", "echo from-settings"),
        ...hookOn("PreToolUze", "echo misspelled-event"),
      },
    }),
  };
}

/**
 * One server name in BOTH the standalone MCP file and the manifest. Neither
 * entry can start, so the finding names the file that won.
 */
export function twoMcpFiles(layout: PluginLayout): Files {
  return {
    [layout.mcpConfigFile]: JSON.stringify({ mcpServers: { db: {} } }),
    [layout.manifestPath]: layout.legacySettings.render({
      name: "two",
      [layout.mcpManifestKey]: { db: { args: [] } },
    }),
  };
}
