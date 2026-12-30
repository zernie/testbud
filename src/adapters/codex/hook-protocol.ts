/**
 * codexHookProtocol — Codex's hook wire protocol.
 * It speaks Claude Code's words (exit 2 / `decision:block` /
 * `permissionDecision:deny`) and is stricter about them: `hook-answer.ts`.
 * The other differences are the env vars a hook receives + the TOML config format
 * (the ENCODING lives in the codec of the settings file; the entry SHAPE is
 * `registration`/`mergeRegistrations` below).
 *
 * Context injection (`hookSpecificOutput.additionalContext`) is ALSO shared — same
 * shape, confirmed against the official Codex hooks docs
 * (developers.openai.com/codex/hooks): supported on SessionStart, UserPromptSubmit,
 * PreToolUse, PostToolUse, SubagentStart. (Earlier docs called this "deferred" —
 * it is not.) Caveats: Stop/SubagentStop/PreCompact carry no context, and
 * Codex marks a hook run failed if it emits an unsupported field for the event.
 *
 * None of it reaches an agent from a hook testbud WRITES: Codex skips the entry
 * `registration` builds (`writtenHooksDoNotRun`).
 */
import { codexCanaryTable } from "./canary.js";
import { codexAnswerEffect } from "./hook-answer.js";
import type { HookProtocol } from "../../core/hook-protocol.js";
import { codexInitRows } from "./init-rows.js";
import { experimental_mergeAsRegistered } from "../../hook-install.js";
import { codexLayout } from "./layout.js";

/** Codex is FLAT: `[[hooks.<event>]]` carries one `{matcher?, command}` per entry. */
const registration: HookProtocol["registration"] = (on, matcher, command) => {
  const entry = matcher === undefined ? { command } : { matcher, command };
  return { hooks: { [on]: [entry] } };
};

/** Each field has its source in `facts.test-support.ts`. */
export const codexHookProtocolStated = {
  name: "codex",
  blockExitCode: 2,
  canary: codexCanaryTable,
  experimental_answerEffect: codexAnswerEffect,
  denyDecisionValues: ["block", "deny"],
  // Codex matchers are anchored regexes (`matcher = "^Bash$"`), unlike Claude
  // Code's exact tool name / `A|B` alternation.
  matcherStyle: "regex",
  // Events that honor `hookSpecificOutput.additionalContext` on Codex, per the
  // official hooks docs. Includes the events testbud's shipped hooks use
  // (PostToolUse, SessionStart), so those nudges reach the Codex agent too.
  injectableEvents: [
    "SessionStart",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "SubagentStart",
  ],
  ...codexInitRows,
  // Measured on codex-cli 0.153.0: a flat entry never runs, and a nested one
  // runs only once the user has approved it.
  // TODO(#1040): drop this when compile and init write the nested entry and
  // say how to approve it (#1070).
  writtenHooksDoNotRun:
    "it ignores the format testbud writes (https://github.com/zernie/testbud/issues/1040), " +
    "and skips every new hook until you approve it (https://github.com/zernie/testbud/issues/1070)",
  eventEnvVars: [
    "session_id",
    "cwd",
    "hook_event_name",
    "model",
    "turn_id",
    "permission_mode",
    "PLUGIN_ROOT",
  ],
  registration,
  mergeRegistrations: experimental_mergeAsRegistered(
    registration,
    codexLayout.projectRootTokens,
  ),
} satisfies HookProtocol;

export const codexHookProtocol: HookProtocol = codexHookProtocolStated;
