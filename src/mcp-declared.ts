/**
 * The MCP servers a repository declares for the harnesses that read it, for the
 * check of the `testbud:mcp` marks in its markdown. A mark says nothing about
 * who reads it, so a server any of them declares is declared (#1438).
 */
import { unique } from "remeda";

import type { FileView } from "./core/file-view.js";
import type { PluginLayout } from "./core/layout.js";
import { declaredMcpServers } from "./mcp-sources.js";

/** The declared servers, or why they are not known. */
export type DeclaredMcp =
  | {
      readonly kind: "declared";
      readonly servers: ReadonlySet<string>;
      /** The files that declare them. */
      readonly files: readonly string[];
    }
  /** These files do not parse, so no mark can be checked. */
  | { readonly kind: "malformed"; readonly files: readonly string[] }
  /** A manifest names its servers elsewhere, so any server may be declared. */
  | { readonly kind: "unjudged" };

/** What the MCP config files of `layouts` declare, together. */
export function declaredMcp(
  view: FileView,
  layouts: readonly PluginLayout[],
): DeclaredMcp {
  const read = layouts.map((l) => declaredMcpServers(view, l));
  const unread = read.flatMap((r) => r.unread);
  const broken = unread.filter((u) => u.kind === "unparsable");
  if (broken.length > 0)
    return {
      kind: "malformed",
      files: unique(broken.map((u) => u.file)),
    };
  if (unread.length > 0) return { kind: "unjudged" };
  const names = read.flatMap((r) => Object.keys(r.servers));
  const files = unique(read.flatMap((r) => Object.values(r.declaredIn)));
  return { kind: "declared", servers: new Set(names), files };
}

/** The config files that do not parse. */
export const unparsedIn = (mcp: DeclaredMcp): readonly string[] =>
  mcp.kind === "malformed" ? mcp.files : [];
