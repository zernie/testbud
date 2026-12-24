/**
 * Which MCP servers a repository declares for one harness, in which files, and
 * which of those files could not be read. The scan, the live check and the
 * `testbud:mcp` marks all read them here, so they never disagree about a file.
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { agentPluginsMcpSources } from "./core/agent-plugins.js";
import type { FileView } from "./core/file-view.js";
import type { McpFile } from "./core/layout-files.js";
import type { PluginLayout } from "./core/layout.js";
import {
  mcpServersFileOf,
  serversIn,
  type McpFileSyntax,
  type McpServers,
  type McpServersFile,
} from "./core/mcp-servers-file.js";
import { join } from "./posix-path.js";

/** An MCP config file its harness reads as strict JSON that does not parse. */
export interface UnreadMcpFile {
  readonly file: string;
  readonly reason: string;
}

/** The declared MCP servers, and the config files whose servers were not read. */
export interface McpServerSources {
  readonly servers: McpServers;
  /** Every file of the ones looked in that is there, declaring any or not. */
  readonly files: readonly string[];
  /**
   * The `mcpFiles` of the layout that hold the servers' key, whatever is under
   * it: a manifest may name a file there instead of the servers themselves.
   */
  readonly declaring: readonly string[];
  /** The file each of `servers` is declared in, by server name. */
  readonly declaredIn: Readonly<Record<string, string>>;
  /** Non-empty: `servers` is missing whatever these files declare (#742). */
  readonly unread: readonly UnreadMcpFile[];
}

/** One MCP config source and what it says about servers. */
export interface JudgedMcpFile {
  readonly file: string;
  readonly config: McpServersFile;
}

const judgedAt = (
  view: FileView,
  file: string,
  syntax: McpFileSyntax,
): JudgedMcpFile => ({
  file,
  config: mcpServersFileOf(view.read(join(view.root, file)), syntax),
});

/**
 * The harness's standalone MCP config file (`layout.mcpConfigFile`), judged in
 * the syntax the harness reads it in. One reader for scan and for the CLI's
 * `testbud:mcp` mark check, so the two never disagree about the same file.
 */
export const standaloneMcpFile = (
  view: FileView,
  layout: PluginLayout,
): JudgedMcpFile =>
  judgedAt(view, layout.mcpConfigFile, layout.mcpFileSyntax ?? "jsonc");

/** A file's text through the view, or `undefined` when it holds none there. */
function textIn(view: FileView, file: string): string | undefined {
  const got = view.read(join(view.root, file));
  return got.kind === "text" ? got.text : undefined;
}

const asObject = Schema.decodeUnknownOption(
  Schema.Record(Schema.String, Schema.Unknown),
);

/** What is under `key` in `value`, when every step down is an object with it. */
const under = (value: unknown, key: readonly string[]): unknown =>
  key.reduce((at, step) => Option.getOrUndefined(asObject(at))?.[step], value);

/** Whether `file` is there, parses, and has something under its key. */
const holdsItsKey =
  (view: FileView) =>
  ({ path, codec, key }: McpFile): boolean => {
    const text = textIn(view, path);
    if (text === undefined) return false;
    try {
      return under(codec.parse(text), key) !== undefined;
    } catch {
      return false;
    }
  };

/**
 * Every file that may declare servers, the last one winning a name declared
 * twice: the harness's own (from the layout, never a hard-coded literal), then
 * the Agent Plugins standard's root `mcp.json` when the repo ships that
 * manifest, which no harness layout names.
 *
 * The manifest is read leniently: one that does not parse is the loader's
 * concern (#740), and Codex's is TOML, which never parses as JSON.
 */
const judgedFiles = (
  view: FileView,
  layout: PluginLayout,
): readonly JudgedMcpFile[] => [
  standaloneMcpFile(view, layout),
  judgedAt(view, layout.manifestPath, "jsonc"),
  ...agentPluginsMcpSources((file) => textIn(view, file)).map((file) =>
    judgedAt(view, file, "json"),
  ),
];

/**
 * The MCP servers the repository declares for `layout`'s harness, merged so a
 * server defined in two files appears once.
 *
 * A standalone config file that does not parse is reported in `unread` rather
 * than read as "no servers", but only in the syntax its harness reads it in: a
 * JSONC file strict JSON cannot read is left unjudged.
 */
export function declaredMcpServers(
  view: FileView,
  layout: PluginLayout,
): McpServerSources {
  const judged = judgedFiles(view, layout);
  const declared = judged.flatMap(({ file, config }) =>
    Object.entries(serversIn(config)).map(([name, server]) => ({
      file,
      name,
      server,
    })),
  );
  return {
    files: judged.filter((j) => j.config.kind !== "absent").map((j) => j.file),
    declaring: layout.mcpFiles.filter(holdsItsKey(view)).map((f) => f.path),
    servers: Object.fromEntries(declared.map((d) => [d.name, d.server])),
    declaredIn: Object.fromEntries(declared.map((d) => [d.name, d.file])),
    unread: judged.flatMap(({ file, config }) =>
      config.kind === "malformed" ? [{ file, reason: config.reason }] : [],
    ),
  };
}
