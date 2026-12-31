/**
 * What Claude Code does with each answer a hook can give, on the real program:
 * `src/testing/hook-answers-on-agent.test-support.ts` says how and what it leaves out.
 */
import { describeOnAgent } from "../../testing/hook-answers-on-agent.test-support.js";
import { claudeCodeAdapter } from "./adapter.js";
import {
  CLAUDE_CODE_ANSWERS,
  CLAUDE_CODE_OLDER,
} from "./hook-answers.test-support.js";

describeOnAgent({
  adapter: claudeCodeAdapter,
  shell: (command) => ({ tool: "Bash", input: { command } }),
  // Not "anything after the output": it adds reminders of its own there.
  told: (result) => result.includes("hook blocking error"),
  table: CLAUDE_CODE_ANSWERS,
  older: { version: "2.1.187 ", rows: CLAUDE_CODE_OLDER },
});
