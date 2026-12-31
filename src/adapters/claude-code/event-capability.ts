/**
 * Claude Code's hook-event capability table — what each event carries and what
 * it honours. The CAPTURE half of `core/event-capability.ts`; see that module
 * for why the table is partial and why `unknown` is fail-open.
 *
 * The table is PARTIAL on purpose. A row is here only when the capability is
 * actually KNOWN — documented by the vendor or measured against a real binary —
 * and every row below carries which. An absent event is not "no capabilities";
 * it is "we have not looked", and the classifier says so rather than guessing.
 *
 * Adding a row is a claim about somebody else's product, so it needs a basis in
 * the comment beside it: `doc` (the vendor documents it) or `measured <date> on
 * <version>` (we ran it). "Probably the same as its sibling event" is not a
 * basis — `SubagentStop` is in here on the vendor's own wording, not on its
 * resemblance to `Stop`.
 */
import type {
  EventCapabilityTable,
  HookChannel,
} from "../../core/event-capability.js";

const STDOUT_CONTEXT: HookChannel = "stdout-context";

/*
 * `halt` (doc, § JSON output, read 2026-10-12): `continue` is a universal field
 * — "If `false`, Claude stops processing entirely after the hook runs" — and
 * "Every event accepts them, but some events discard them [...]. Each event's
 * section says so." The rows that carry `halt` have no such sentence in
 * their sections (and § JSON output names PreToolUse and PostToolUse: "the stop
 * applies even when the tool call fails"). § PreCompact and § Notification
 * each say they discard `continue`; SessionEnd has no turn left to stop.
 * https://code.claude.com/docs/en/hooks
 */
export const claudeCodeEventCapabilities: EventCapabilityTable = {
  capturedFrom:
    "code.claude.com/docs/en/hooks (claude-code 2.1.358, read 2026-12-28) + inject/veto measured 2026-09-16 headless",
  events: {
    // doc: SessionStart context is prepended to the session. MEASURED 2026-09-16:
    // inject lands; exit 2 is ignored entirely (it is in noEffectHookEvents).
    // doc (§ Exit code 0, read 2026-10-11): plain stdout is context here — "The
    // exceptions are `UserPromptSubmit`, `UserPromptExpansion`, `SessionStart`,
    // and `PostModelSwitch`, where Claude Code adds plain-text stdout as context".
    SessionStart: {
      carries: "session",
      honours: ["inject", STDOUT_CONTEXT, "halt"],
      matcher: false,
      denyShape: "exit-code",
    },
    // doc: exit 2 blocks the prompt and erases it; plain stdout becomes context
    // (the same § Exit code 0 sentence as SessionStart).
    UserPromptSubmit: {
      carries: "prompt",
      honours: ["veto", "inject", STDOUT_CONTEXT, "halt"],
      matcher: false,
      denyShape: "exit-code",
    },
    // doc: the one event with `hookSpecificOutput.permissionDecision`, and the
    // one that can `ask`. The top-level `decision` blocks with "block" and is
    // dropped with "deny" (hook-block.real-agent.test.ts).
    // MEASURED 2026-09-16: additionalContext also lands here — the reason this
    // table exists at all, since `injectableEvents` had said otherwise on an
    // assumption nobody had run.
    PreToolUse: {
      carries: "tool",
      honours: ["veto", "ask", "inject", "halt"],
      matcher: true,
      denyShape: "permission-decision",
    },
    // doc: exit 2 feeds stderr back to the MODEL but the tool has already run —
    // feedback, never a veto. NOT `stdout-context`, and NOT stderr at exit 0:
    // "Claude never sees stderr from a hook that exits 0" (§ Exit code 0) — the
    // channel a downstream KB linter used for weeks, delivering nothing. This distinction is why `hook-block-ineffective`
    // does not flag PostToolUse and would cry wolf if it did.
    PostToolUse: {
      carries: "tool",
      honours: ["feedback", "inject", "halt"],
      matcher: true,
      denyShape: "exit-code",
    },
    // doc: exit 2 blocks the agent from stopping (the gate-until-tests-pass
    // shape). MEASURED 2026-09-16: inject lands too.
    Stop: {
      carries: "stop",
      honours: ["veto", "inject", "halt"],
      matcher: false,
      denyShape: "exit-code",
    },
    // doc: same block semantics as Stop, for a subagent. Inject NOT claimed —
    // it was not measured, and Stop's behaviour is not evidence about it.
    SubagentStop: {
      carries: "stop",
      honours: ["veto", "halt"],
      matcher: false,
      denyShape: "exit-code",
    },
    // doc + noEffectHookEvents: a block decision here is silently ignored
    // ENTIRELY — no veto AND no model feedback. A hook on these two is inert
    // whatever it returns, which is exactly what `honours: []` says.
    SessionEnd: {
      carries: "none",
      honours: [],
      matcher: false,
      denyShape: "exit-code",
    },
    Notification: {
      carries: "none",
      honours: [],
      matcher: false,
      denyShape: "exit-code",
    },
    // doc (§ PreCompact, read 2026-12-28): "Exit with code 2 to block
    // compaction", and at exit 0 "Claude Code uses its stdout as instructions
    // for the compaction summary".
    PreCompact: {
      carries: "none",
      honours: ["veto", STDOUT_CONTEXT],
      matcher: false,
      denyShape: "exit-code",
    },
    // doc (§ Interrupt, since 2.1.335): "Claude Code ignores the hook's output
    // and exit code", but for a terminal sequence.
    Interrupt: {
      carries: "none",
      honours: [],
      matcher: false,
      denyShape: "exit-code",
    },
    // doc (§ PreModelSwitch decision control, since 2.1.251): "Exit code 2 or a
    // top-level `decision: "block"` cancels the switch", `permissionDecision`
    // may be `ask`, and `additionalContext` is not accepted.
    PreModelSwitch: {
      carries: "none",
      honours: ["veto", "ask", "halt"],
      matcher: false,
      denyShape: "exit-code",
    },
    // doc (§ PostModelSwitch, since 2.1.251): "It can't block, because the model
    // has already changed"; plain stdout and `additionalContext` reach Claude
    // "with the next request after the switch". `inject` is left out until a real
    // run has seen it arrive: a compiled hook's notice is sent on that claim.
    PostModelSwitch: {
      carries: "none",
      honours: [STDOUT_CONTEXT, "halt"],
      matcher: false,
      denyShape: "exit-code",
    },
    // doc (§ PreSkillShellCommand, since 2.1.332): exit 2 or
    // `permissionDecision: "deny"` blocks the injected command; "You can block a
    // command from this hook, but you can't approve or change one".
    PreSkillShellCommand: {
      carries: "tool",
      honours: ["veto", "halt"],
      matcher: true,
      denyShape: "exit-code",
    },
  },
};
