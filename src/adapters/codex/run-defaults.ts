/**
 * What a Codex run gets when neither its request nor its eval names it
 * (`HarnessLiveDriver.runDefaults`). `codexEvalRunner` passes no `-m`, no
 * effort, no tool list, no permission mode and no settings: Codex runs on what its own config
 * names, so an eval that names one of them is refused before any run rather
 * than silently ignored.
 */
import type { RunDefaults } from "../../entries/harness/kit.js";

const PICKS = "harness-picks";

/** The Codex live driver's run defaults. */
export const codexRunDefaults: RunDefaults = {
  model: {
    kind: PICKS,
    why: "`codex exec` runs on the model its own config names, and testbud passes none",
  },
  tools: {
    kind: PICKS,
    why: "`codex exec` has no per-run tool list: it runs every tool its own config allows",
  },
  allowedTools: {
    kind: PICKS,
    why: "testbud runs `codex exec` with approvals bypassed, so every call is already approved",
  },
  permissionMode: {
    kind: PICKS,
    why: "testbud runs `codex exec` with approvals bypassed, the one mode it runs in",
  },
  settings: {
    kind: PICKS,
    why: "`codex exec` reads only its own config, and a request's settings are another harness's vocabulary",
  },
  effort: {
    kind: PICKS,
    why: "testbud has not measured how `codex exec` takes a reasoning effort, so it passes none",
  },
  // Each skill of a plugin dir is installed into the project's skill root; a
  // part with no counterpart is refused by the runner (`./plugin-parts.io.ts`).
  plugin: { kind: "passed" },
  timeoutMs: 240_000,
  experimental_interceptTools: {
    kind: "refused",
    why: "`codex exec` reads only its own config, so the deny hook testbud writes for a run never runs there",
  },
  experimental_stubs: {
    kind: "refused",
    why: "testbud starts `codex exec` with its own environment, not the run's, so a stub directory on the run's PATH would never be found",
  },
  experimental_workspace: {
    kind: "refused",
    why: "a workspace copy is not supported on Codex yet",
  },
  experimental_home: {
    kind: "refused",
    why: "testbud starts `codex exec` with its own environment, not the run's, so it reads your own `~/.codex`",
  },
};
