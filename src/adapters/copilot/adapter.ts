/**
 * copilotAdapter — EXPERIMENTAL, internal-only: GitHub Copilot CLI, read only.
 * Written against the public kit alone, as an adapter outside this repository
 * would be. NOT registered in `src/adapter-registry.ts` and NOT exported, so
 * nothing selects it yet.
 */
import {
  layouts,
  type DetectSignal,
  type HarnessAdapter,
} from "../../entries/harness/kit.js";
import { copilotDialect } from "./dialect.js";
import { copilotHookProtocol } from "./hook-protocol.js";
import { copilotLayout } from "./layout.js";

export const copilotAdapter = {
  name: "copilot",
  harnessTesting: false,
  shellHooks: true,
  subagents: true,
  dialect: copilotDialect,
  layout: copilotLayout,
  hookProtocol: copilotHookProtocol,
  claims: (path: string): boolean => layouts.claims(copilotLayout, path),
  detect(exists: (repoRelative: string) => boolean): DetectSignal {
    if (exists(copilotLayout.settingsPath))
      return { specificity: 3, via: "settings" };
    // Its own file, unlike a bare AGENTS.md: no other agent is named by it.
    if (exists(copilotLayout.instructionFile))
      return { specificity: 3, via: "instruction-file" };
    return { specificity: 0, via: "instruction-file" };
  },
  advisories: (): readonly string[] => [],
} as const satisfies HarnessAdapter;
