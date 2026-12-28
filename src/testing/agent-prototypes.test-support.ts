/**
 * Test support: the agents testbud has no adapter for, which hold the ports to
 * agents built differently from the registered ones. Copilot and Cursor are whole
 * adapters; Gemini is the least layout its hook files need: one settings file, a
 * hook switched off by its name.
 *
 * A prototype goes when its agent's adapter ships: the adapter takes its place
 * in every test that reads it.
 */
import type { HarnessAdapter } from "../core/adapter.js";
import type { PluginLayout } from "../core/layout.js";
import { settingsCodecs } from "../core/settings-codec.js";
import { copilotPrototype } from "./copilot-prototype.test-support.js";
import { cursorPrototype } from "./cursor-prototype.test-support.js";

/** The prototypes that are whole adapters: every port contract runs over them. */
export const AGENT_PROTOTYPES = [
  copilotPrototype,
  cursorPrototype,
] as const satisfies readonly HarnessAdapter[];

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const NOTHING = {
  surfaces: {},
  mcpFiles: [],
  manifests: [],
  pluginRootTokens: [],
  instructionChain: () => ({
    loaded: [],
    unloaded: [],
    imports: [],
    patterns: [],
    redirects: [],
  }),
} as const satisfies Partial<PluginLayout>;

/** Gemini CLI: one settings file switches every hook off, or the ones it names. */
export const geminiPrototype: PluginLayout = {
  ...NOTHING,
  name: "gemini",
  instructionFile: "GEMINI.md",
  owns: { files: ["GEMINI.md"], dirs: [".gemini"] },
  settings: {
    repo: [{ path: ".gemini/settings.json", codec: settingsCodecs.json }],
  },
  experimental_hookSwitches: ({ settings: { hooksConfig } }) => {
    if (!isRecord(hooksConfig)) return [];
    const { enabled, disabled } = hooksConfig;
    const named: readonly unknown[] = Array.isArray(disabled) ? disabled : [];
    return [
      ...(typeof enabled === "boolean"
        ? [
            {
              reach: "all" as const,
              off: !enabled,
              key: "hooksConfig.enabled",
            },
          ]
        : []),
      ...named
        .filter((hook) => typeof hook === "string")
        .map((hook) => ({
          reach: "hook" as const,
          hook,
          key: "hooksConfig.disabled",
        })),
    ];
  },
};
