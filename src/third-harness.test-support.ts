/**
 * Test support: a harness testbud does not register, for tests that a list of
 * harnesses holds however many there are. Two hide a rule like "the first, else
 * the last"; three do not. It keeps its settings and subagents in files of its
 * own and shares the cross-tool instruction file and skills folder with the
 * harness that reads `AGENTS.md`, so some paths belong to two of the three.
 */
import { ADAPTERS, adapterForInstructionFile } from "./adapter-registry.js";
import type { HarnessAdapter } from "./core/adapter.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import type { PluginLayout } from "./core/layout.js";
import { settingsCodecs } from "./core/settings-codec.js";
import { layoutClaims } from "./core/surface-discovery.js";

/** The registered harness that reads `file` as its instruction file. */
export function readerOf(file: "CLAUDE.md" | "AGENTS.md"): HarnessAdapter {
  const adapter = adapterForInstructionFile(file);
  if (adapter === undefined) throw new Error(`no harness reads ${file}`);
  return adapter;
}

const crossTool = readerOf("AGENTS.md");
const SETTINGS = "third.json";
const FILE = { path: SETTINGS, codec: crossTool.layout.legacySettings };

const layout: PluginLayout = {
  ...crossTool.layout,
  name: "third",
  surfaces: {
    ...crossTool.layout.surfaces,
    agent: [{ dir: ".third/agents", scope: "project" }],
  },
  settings: { repo: [FILE] },
  hookFiles: [{ kind: "file", path: ".third/hooks.json", scope: "project" }],
  mcpFiles: [
    { ...FILE, key: ["mcp_servers"] },
    { path: ".mcp.json", codec: settingsCodecs.json, key: ["mcpServers"] },
  ],
  manifests: [FILE],
  manifestPath: SETTINGS,
  settingsPath: SETTINGS,
  owns: { files: [SETTINGS], dirs: [".third"] },
  hooksConventionPath: ".third/hooks.json",
  legacySurfaces: {
    ...crossTool.layout.legacySurfaces,
    agent: ".third/agents",
  },
};

/** The unregistered harness. */
export const thirdHarness: HarnessAdapter = {
  ...crossTool,
  name: layout.name,
  layout,
  claims: (path) => layoutClaims(layout, path),
  detect: (exists) =>
    exists(SETTINGS)
      ? { specificity: 3, via: "manifest" }
      : { specificity: 0, via: "manifest" },
};

/** Every registered harness and one more, in registry order. */
export const THREE: NonEmpty<HarnessAdapter> = [...ADAPTERS, thirdHarness];
