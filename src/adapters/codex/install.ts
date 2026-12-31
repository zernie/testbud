/** What `testbud init` installs for Codex. Pure data and one pure function. */
import type {
  HarnessInstall,
  PluginInstall,
  PluginSource,
} from "../../entries/harness/kit.js";

const MARKET = "codex plugin marketplace";

/**
 * Codex installs testbud as a plugin with its own commands: it reads the
 * plugin manifest as it is and takes the skills that manifest names, so no
 * other author's program runs. `./install.e2e.test.ts` runs these commands
 * for real.
 *
 * Codex refuses a marketplace it already has at another tag, so the second try
 * removes the old one first. The skills installed before stay in Codex's own
 * copy until `plugin add` replaces them, so a failed upgrade loses nothing.
 */
function installPlugin(plugin: PluginSource): PluginInstall {
  const ref = plugin.tag === null ? [] : ["--ref", plugin.tag];
  const sparse = plugin.folders.flatMap((dir) => ["--sparse", dir]);
  const add = [MARKET, "add", plugin.repository, ...ref, ...sparse].join(" ");
  return {
    commands: [
      `${add} || (${MARKET} remove testbud && ${add})`,
      "codex plugin add testbud@testbud",
    ],
    successMessage:
      "✓ Installed the testbud plugin in Codex, for this machine: its skills are named testbud:<skill>",
  };
}

export const codexInstall: HarnessInstall = {
  // Raise it when the nightly says it is old (`scripts/check-download-age.ts`),
  // after `npm run test:harness` passes on the new one.
  cli: { name: "@openai/codex", version: "0.180.0" },
  // Quoted in `src/skill-links.ts`.
  followsSkillLinks: true,
  installPlugin,
};
