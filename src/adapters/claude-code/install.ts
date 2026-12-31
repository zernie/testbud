/** What `testbud init` installs for Claude Code. Pure data. */
import type { HarnessInstall } from "../../entries/harness/kit.js";

export const claudeCodeInstall: HarnessInstall = {
  // Raise it when the nightly says it is old (`scripts/check-download-age.ts`),
  // after `npm run test:harness` passes on the new one.
  cli: { name: "@anthropic-ai/claude-code", version: "2.1.358" },
  // Quoted in `src/skill-links.ts`.
  followsSkillLinks: true,
  // No `installPlugin`: the plugin carries the hooks `init` already wrote.
};
