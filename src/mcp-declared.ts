/**
 * The MCP servers a repository declares for the harnesses that read it, for the
 * check of the `testbud:mcp` marks in its markdown. A mark says nothing about
 * who reads it, so a server any of them declares is declared (#1438).
 */
import type { FileView } from "./core/file-view.js";
import type { PluginLayout } from "./core/layout.js";
import { serversIn } from "./core/mcp-servers-file.js";
import { standaloneMcpFile } from "./mcp-sources.js";

/** The declared servers, or why they are not known. */
export type DeclaredMcp =
  | { readonly kind: "declared"; readonly servers: ReadonlySet<string> }
  /** These files do not parse, so no mark can be checked. */
  | { readonly kind: "malformed"; readonly files: readonly string[] }
  /** A file this reader cannot judge may declare any server. */
  | { readonly kind: "unjudged" };

/** What the standalone MCP config files of `layouts` declare, together. */
export function declaredMcp(
  view: FileView,
  layouts: readonly PluginLayout[],
): DeclaredMcp {
  const judged = layouts.map((l) => standaloneMcpFile(view, l));
  const malformed = judged.filter((j) => j.config.kind === "malformed");
  if (malformed.length > 0)
    return {
      kind: "malformed",
      files: [...new Set(malformed.map((j) => j.file))],
    };
  if (judged.some((j) => j.config.kind === "unjudged"))
    return { kind: "unjudged" };
  const names = judged.flatMap((j) => Object.keys(serversIn(j.config)));
  return { kind: "declared", servers: new Set(names) };
}
