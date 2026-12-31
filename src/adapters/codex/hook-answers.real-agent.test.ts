/**
 * What Codex does with each answer a hook can give, on the real program:
 * `src/testing/hook-answers-on-agent.test-support.ts` says how and what it leaves out.
 */
import {
  describeOnAgent,
  OUTPUT,
} from "../../testing/hook-answers-on-agent.test-support.js";
import { codexAdapter } from "./adapter.js";
import { CODEX_ANSWERS } from "./hook-answers.test-support.js";

describeOnAgent({
  adapter: codexAdapter,
  shell: (cmd) => ({ tool: "shell", input: { cmd } }),
  // It puts the answer in place of the output.
  told: (result) => !result.includes(OUTPUT),
  table: CODEX_ANSWERS,
});
