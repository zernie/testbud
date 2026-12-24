/**
 * opencodeAdapter — EXPERIMENTAL, internal-only prototype `HarnessAdapter`. It
 * holds the kit to a harness whose hooks are in-process JS/TS plugin modules
 * and not shell processes: `shellHooks: false`, no `hookProtocol`.
 *
 * It is deliberately NOT registered in `src/adapter-registry.ts` and NOT exported
 * from any `testbud/*` subpath, so the CLI never auto-detects OpenCode and
 * consumers can't import it. Promote it (register + `testbud/opencode` export +
 * the deferred transport renderers) only when OpenCode support actually ships.
 */
import {
  layouts,
  type DetectSignal,
  type HarnessAdapter,
} from "../../entries/harness/kit.js";
import { opencodeDialect } from "./dialect.js";
import { opencodeLayout } from "./layout.js";

const CONFIG_FILES: readonly string[] = (
  opencodeLayout.settings?.repo ?? []
).map((f) => f.path);

export const opencodeAdapter = {
  name: "opencode",
  // No driver yet, so no test tier: `./runtime.ts` and `./model-mock.ts` stay
  // out until the change that adds one sets this to `true`.
  harnessTesting: false,
  shellHooks: false,
  subagents: true,
  dialect: opencodeDialect,
  layout: opencodeLayout,
  // Derived from the layout, never listed again here — see `claims` on
  // `HarnessAdapter` for why this method takes a PATH and not a root.
  // The config files are asked here until `layouts.claims` reads `settings`.
  claims: (path: string): boolean =>
    CONFIG_FILES.includes(path) || layouts.claims(opencodeLayout, path),
  detect(exists: (repoRelative: string) => boolean): DetectSignal {
    // Its own config file is a strong signal; a bare AGENTS.md is weak, since
    // many harnesses read it.
    if (CONFIG_FILES.some(exists)) return { specificity: 3, via: "settings" };
    if (exists(opencodeLayout.instructionFile))
      return { specificity: 1, via: "instruction-file" };
    return { specificity: 0, via: "instruction-file" };
  },
  /** Nothing to say about an OpenCode install. */
  advisories: (): readonly string[] => [],
} as const satisfies HarnessAdapter;
