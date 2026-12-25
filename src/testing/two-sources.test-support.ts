/**
 * Two files of one harness that say the same KIND of thing (hooks, MCP
 * servers), so a test can pin which file the readers take it from.
 */
import { mergeAll } from "remeda";

import type { McpFile } from "../core/layout-files.js";
import { settingsFiles, settingsTarget } from "../core/layout-lists.js";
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
  const own = layout.hookFiles
    ?.flatMap((hook) => (hook.kind === "file" ? [hook.path] : []))
    .at(0);
  const settings = settingsTarget(layout);
  if (own === undefined || settings === undefined)
    throw new Error(`${layout.name} names no hooks file or no settings file`);
  return {
    [own]: JSON.stringify({
      hooks: hookOn("PostToolUse", "echo from-hooks-file"),
    }),
    [settings.path]: settings.codec.render({
      hooks: {
        ...hookOn("PreToolUse", "echo from-settings"),
        ...hookOn("PreToolUze", "echo misspelled-event"),
      },
    }),
  };
}

/** `servers` where `file` declares them, in the file's own format, with `rest` beside. */
export function declaring(
  { path, codec, key: [top, ...deeper] }: McpFile,
  servers: unknown,
  rest: Readonly<Record<string, unknown>> = {},
): Files {
  const under = deeper.reduceRight((v, k) => ({ [k]: v }), servers);
  return { [path]: codec.render({ ...rest, [top]: under }) };
}

/**
 * One server name in every file the harness reads servers from. No entry can
 * start, so the finding names the file that won. An entry with no `command` is
 * valid in a settings file (it overrides the user's server), so there the entry
 * is not an object at all.
 */
export function twoMcpFiles(layout: PluginLayout): Files {
  const settings = new Set(settingsFiles(layout).map((f) => f.path));
  return mergeAll(
    layout.mcpFiles.map((file) =>
      declaring(
        file,
        { db: settings.has(file.path) ? "off" : { args: [] } },
        { name: "two" },
      ),
    ),
  );
}
