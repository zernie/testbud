/**
 * `testbud eval --harness=codex` runs a six-concept eval file, the `codex`
 * binary a fake that prints the JSONL `codex exec --json` prints: an agent
 * message and the turn's usage. Codex runs unconfined here, so the eval's
 * opt-out is joined by the Codex gate's own variable. The cases are the
 * shared ones (`src/testing/eval-kit-cli.test-support.ts`).
 */
import { describe } from "vitest";

import { symlinkSync } from "node:fs";
import { join } from "node:path";

import { makeTmpDir } from "../../core/tmp-root.js";
import {
  kitCliCases,
  kitCliStopCases,
  kitCliUnjudgedCases,
  type KitCliFake,
} from "../../testing/eval-kit-cli.test-support.js";
import { codexAdapter } from "./adapter.js";
import { CODEX_EVAL_UNCONFINED_ENV } from "./eval-gate.io.js";

const message = `{ type: "item.completed", item: { id: "item_1", type: "agent_message", text } }`;
const failed = `{ type: "turn.failed", error: { message: "stream error: 429 Too Many Requests" } }`;
const usage = `{ type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } }`;

/** Codex's usage-limit wording, with the apostrophe `apostrophe`. */
const usageLimit = (apostrophe: string): string =>
  JSON.stringify(
    `You${apostrophe}ve hit your usage limit. Try again at 8:37 AM.`,
  );
/** An `error` and a `turn.failed` carrying `said` (a JS expression), then exit 1. */
const refused = (said: string): string =>
  `{ console.log(JSON.stringify({ type: "error", message: ${said} })); ` +
  `console.log(JSON.stringify({ type: "turn.failed", error: { message: ${said} } })); process.exit(1); }`;
const BLIP = JSON.stringify(
  "stream disconnected before completion: error sending request",
);

/** The PATH a run gets when `codex` is not installed: node alone. */
/**
 * A PATH with node and nothing else: node's own bin directory also holds
 * every globally installed CLI (CI installs the real codex there), so it
 * cannot stand in for "no codex on PATH".
 */
const NO_CODEX = (() => {
  const dir = makeTmpDir("no-codex");
  symlinkSync(process.execPath, join(dir, "node"));
  return dir;
})();

const FAKE: KitCliFake = {
  adapter: codexAdapter,
  script:
    `if (process.argv.includes("--version")) { console.log("codex-cli 9.9.9"); process.exit(0); }\n` +
    `const mode = process.env.FAKE_MODE ?? "";\n` +
    `if (process.env.FAKE_ERROR) { console.log(JSON.stringify(${failed})); process.exit(1); }\n` +
    `if (mode === "limit") ${refused(usageLimit("'"))}\n` +
    `if (mode === "limit-curly") ${refused(usageLimit("\u2019"))}\n` +
    `if (mode === "blip") ${refused(BLIP)}\n` +
    `if (mode === "sigkill") process.kill(process.pid, "SIGKILL");\n` +
    `const text = process.env.FAKE_REPLY ?? "";\n` +
    `console.log(JSON.stringify(${message}));\n` +
    `console.log(JSON.stringify(${usage}));\n`,
  // CI sets TESTBUD_EXPECT_SANDBOX=1, which refuses an unconfined Codex eval
  // even with the opt-out; this fake runs unconfined on purpose.
  env: {
    [CODEX_EVAL_UNCONFINED_ENV]: "test: a fake codex on PATH",
    TESTBUD_EXPECT_SANDBOX: "",
  },
  setupLoss: { env: { PATH: NO_CODEX } },
  servedModel: "not-printed",
};

describe("`testbud eval` runs the six-concept form on Codex", () => {
  kitCliCases(FAKE);
});

describe("`testbud eval` on Codex stops on a loss every run would meet", () => {
  kitCliStopCases(FAKE);
});

describe("`testbud eval` on Codex prints what a run that judged no claim measured", () => {
  kitCliUnjudgedCases(FAKE);
});
