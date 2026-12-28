/**
 * Which MCP servers a repository declares for one harness, in which files, and
 * which of those files could not be read. The scan, the live check and the
 * `testbud:mcp` marks all read them here, so they never disagree about a file.
 */
import { mapValues, reverse } from "remeda";

import { agentPluginsMcpSources } from "./core/agent-plugins.js";
import type { FileView } from "./core/file-view.js";
import type { McpFile } from "./core/layout-files.js";
import { settingsFiles } from "./core/layout-lists.js";
import type { PluginLayout } from "./core/layout.js";
import {
  mcpServersFileOf,
  serversIn,
  type McpServer,
  type McpServers,
  type McpServersFile,
} from "./core/mcp-servers-file.js";
import { jsonSettingsCodec } from "./core/settings-codec.js";
import { join } from "./posix-path.js";

/** A file whose servers were not read, so any server may be declared in it. */
export type UnreadMcpFile =
  /** Its harness cannot read it either: a defect of the file. */
  | {
      readonly kind: "unparsable";
      readonly file: string;
      readonly reason: string;
      /** A manifest: most declare no servers, so a broken one is no sign of any. */
      readonly manifest: boolean;
    }
  /**
   * A manifest that names a file of servers (or a list of them) instead of the
   * servers: valid, and testbud does not follow it.
   */
  | { readonly kind: "not-modelled"; readonly file: string };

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

/** Whether a file whose servers were not read is itself a sign of servers. */
export const hidesServers = (file: UnreadMcpFile): boolean =>
  file.kind === "not-modelled" || !file.manifest;

/** One MCP config source and what it says about servers. */
interface JudgedMcpFile {
  readonly file: string;
  readonly config: McpServersFile;
}

/** A file's text through the view, or `undefined` when it holds none there. */
function textIn(view: FileView, file: string): string | undefined {
  const got = view.read(join(view.root, file));
  return got.kind === "text" ? got.text : undefined;
}

const orOverride = (server: McpServer): McpServer =>
  server.kind === "unstartable" && server.why === "no-command-or-url"
    ? { kind: "override" }
    : server;

/**
 * A settings file is one layer of several: the harness merges the user's own
 * file, which testbud never reads, under the project's before it looks for a
 * `command`. So an entry with none there (`enabled = false` alone) changes a
 * server the user has, and is not one that cannot start. Codex does it so:
 * its loader merges the layers as TOML, then parses each server.
 */
const asLayer = (config: McpServersFile): McpServersFile =>
  config.kind === "servers"
    ? { ...config, servers: mapValues(config.servers, orOverride) }
    : config;

const judgedIn =
  (view: FileView, layers: ReadonlySet<string>) =>
  (file: McpFile): JudgedMcpFile => {
    const config = mcpServersFileOf(
      view.read(join(view.root, file.path)),
      file,
    );
    return {
      file: file.path,
      config: layers.has(file.path) ? asLayer(config) : config,
    };
  };

// TODO(#957): the adapter says whether its harness reads this file, and in what order.
/** The Agent Plugins standard's root `mcp.json`, when the repo ships its manifest. */
const standardFiles = (view: FileView): readonly McpFile[] =>
  agentPluginsMcpSources((file) => textIn(view, file)).map((path) => ({
    path,
    codec: jsonSettingsCodec,
    key: ["mcpServers"],
  }));

/** Why the servers of a file that is there were not read, if they were not. */
const unreadIn =
  (manifests: ReadonlySet<string>) =>
  ({ file, config }: JudgedMcpFile): readonly UnreadMcpFile[] => {
    const manifest = manifests.has(file);
    if (config.kind === "wrong-shape" && manifest)
      return [{ kind: "not-modelled", file }];
    return config.kind === "unparsable" || config.kind === "wrong-shape"
      ? [{ kind: "unparsable", file, reason: config.reason, manifest }]
      : [];
  };

const holdsItsKey = ({ config }: JudgedMcpFile): boolean =>
  config.kind === "servers" || config.kind === "wrong-shape";

/** Every server of `judged` with its file; of one name the last is kept. */
const merged = (
  judged: readonly JudgedMcpFile[],
): Pick<McpServerSources, "servers" | "declaredIn"> => {
  const declared = judged.flatMap(({ file, config }) =>
    Object.entries(serversIn(config)).map(([name, server]) => ({
      file,
      name,
      server,
    })),
  );
  return {
    servers: Object.fromEntries(declared.map((d) => [d.name, d.server])),
    declaredIn: Object.fromEntries(declared.map((d) => [d.name, d.file])),
  };
};

const pathsOf = (
  files: readonly { readonly path: string }[],
): ReadonlySet<string> => new Set(files.map((f) => f.path));

/**
 * The MCP servers the repository declares for `layout`'s harness: those of
 * every file of `layout.mcpFiles`, then of the Agent Plugins standard's root
 * `mcp.json`, which no harness layout names. A server declared twice appears
 * once. Of the layout's files the first in the list wins it; the standard's
 * file wins over them all.
 */
export function declaredMcpServers(
  view: FileView,
  layout: PluginLayout,
): McpServerSources {
  const judge = judgedIn(view, pathsOf(settingsFiles(layout)));
  const own = layout.mcpFiles.map(judge);
  // Weakest first: the last entry of a name is the one kept.
  const judged = [...reverse(own), ...standardFiles(view).map(judge)];
  return {
    ...merged(judged),
    files: judged.filter((j) => j.config.kind !== "absent").map((j) => j.file),
    declaring: own.filter(holdsItsKey).map((j) => j.file),
    unread: judged.flatMap(unreadIn(pathsOf(layout.manifests))),
  };
}
