/**
 * claudeCodeHookProtocol — the Claude Code `HookProtocol`: a hook blocks via exit
 * code 2 or a `permissionDecision: "deny"` / `decision: "block"` JSON decision;
 * the event arrives on stdin. Which answers it drops is `hook-answer.ts`. A Codex adapter's `codexHookProtocol` is nearly identical (the same
 * decision model), adding its own `eventEnvVars` (session_id/PLUGIN_ROOT/…).
 */
import { claudeCodeCanaryTable } from "./canary.js";
import { claudeCodeAnswerEffect } from "./hook-answer.js";
import type { HookProtocol } from "../../core/hook-protocol.js";
import { claudeCodeHookCondition } from "./hook-condition.js";
import { experimental_mergeAsRegistered } from "../../hook-install.js";
import { claudeCodeLayout } from "./layout.js";
import { claudeCodeInitRows } from "./init-rows.js";

const registration: HookProtocol["registration"] = (
  on,
  matcher,
  command,
  onFailure,
) => {
  const handler =
    onFailure === undefined
      ? { type: "command", command }
      : { type: "command", command, onFailure };
  const entry =
    matcher === undefined
      ? { hooks: [handler] }
      : { matcher, hooks: [handler] };
  return { hooks: { [on]: [entry] } };
};

/** Each field has its source in `facts.test-support.ts`. */
export const claudeCodeHookProtocolStated = {
  name: "claude-code",
  blockExitCode: 2,
  canary: claudeCodeCanaryTable,
  denyDecisionValues: ["block", "deny"],
  eventEnvVars: [],
  // `{"continue": false}` ends the turn. The tool call it answers still runs.
  haltsTurnField: "continue",
  experimental_answerEffect: claudeCodeAnswerEffect,
  // Events that honor `hookSpecificOutput.additionalContext` (developer-context
  // injection). Covers testbud's shipped inject hooks (the SessionStart lint
  // summary, the PostToolUse refs / eval-lock nudges) AND the two events added
  // 2026-09-15 after a MEASUREMENT contradicted the assumption below.
  //
  // `PreToolUse` and `Stop` were absent because the port's doc-comment asserted
  // that "a few (Stop, SubagentStop, PreCompact) carry no context on either"
  // harness. That was never measured for Claude Code. Measured on 2.1.273 by
  // emitting `additionalContext` from a hook on each event and reading the
  // model's OWN request back (`check.received` over a real `runHarnessTest`
  // run, not the hook's stdout): both events DELIVER. The prior list was
  // therefore a self-inflicted gate — the runtime refused to emit a shape the
  // harness would have honored, and the four affected react hooks read as
  // "undeliverable by vocabulary" when they were undeliverable by our choice.
  //
  // HONEST SCOPE: measured HEADLESS (`claude -p`, which is what runHarnessTest
  // drives). Interactive is unverified, and for the `ask` channel the two
  // plausibly differ (headless has nobody to ask) — but `ask` is a GATE
  // channel, not this inject one, so it does not bear on this list.
  // `SubagentStop`/`PreCompact` stay out: not measured, so not claimed.
  // So does `PostModelSwitch`: the vendor documents `additionalContext` there
  // (since 2.1.251), but the Claude Code this repo tests against is older and
  // never fires it, so nothing here has seen it deliver.
  injectableEvents: [
    "SessionStart",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "Stop",
  ],
  // The `if` field: a permission-rule pattern deciding whether the hook is spawned
  // at all. See ./hook-condition.ts — without it a conditional guard was reported
  // as blocking every disaster in the battery.
  condition: claudeCodeHookCondition,
  ...claudeCodeInitRows,
  // What `init` installed before #751: the marketplace plugin, recorded in
  // Claude Code's per-machine plugin registry.
  legacyHookPlugin: {
    registry: [".claude", "plugins", "installed_plugins.json"],
    id: "testbud@testbud",
    uninstall: "claude plugin uninstall testbud@testbud",
  },
  // Claude Code NESTS: one matcher block holds a list of commands. The failure
  // policy is a key on the handler itself, beside `type` and `command`
  // (`onFailure`, documented at code.claude.com/docs/en/hooks; v2.1.295+).
  registration,
  mergeRegistrations: experimental_mergeAsRegistered(
    registration,
    claudeCodeLayout.projectRootTokens,
  ),
} satisfies HookProtocol;

export const claudeCodeHookProtocol: HookProtocol =
  claudeCodeHookProtocolStated;
