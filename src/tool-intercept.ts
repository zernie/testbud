/**
 * Tool interception — the eval-tier half of the tool-call spy.
 *
 * The eval tier drives the REAL model, so the agent's tool decisions are genuine.
 * But letting a side-effecting tool actually run — a paid image API, `git push`,
 * spawning a paid subagent — makes the eval expensive and dangerous. An
 * **intercept** lets the model emit the `tool_use` (so its arguments are captured
 * in the `Trace`, where `check.tool(name, { with })` asserts on them) while a PreToolUse
 * hook **denies the real execution** with a block message. The run stays cheap and
 * side-effect-free, but the agent's *decision* — the thing a completion grader
 * can't see — is fully observable.
 *
 * This module is the PURE decision + wiring core, mirroring the agent-contract
 * rail (`src/adapters/claude-code/agent-runtime.ts`):
 *
 * - `decideIntercept` — does this call get intercepted, and with what deny reason;
 * - `interceptToolsMatcher` — the PreToolUse matcher routing the named tools
 *   through `testbud hook-runtime intercept-tool`;
 * - `serializeIntercepts` — the list file (incl. RegExp matchers) the hook
 *   subprocess reads back.
 *
 * The hook denies with a `permissionDecision: "deny"` answer on stdout and exit
 * 0, so the model reads the reason without the hook's command. IMPORTANT — Claude Code surfaces that to the model as a
 * *blocked* call: the tool is intercepted (prevented), NOT executed, and the model
 * is NOT handed a faked successful return. So this is **intercept-and-prevent +
 * observe the attempt**, not a faithful tool mock: it's sound for "did the agent
 * ATTEMPT X / call it with these args / push to the wrong branch" (first-attempt
 * questions, where what happens after doesn't matter), and unsound for "stub the
 * tool and let the trajectory continue as if it succeeded" (the model is told it
 * was blocked, so a multi-step flow that needs the real result will derail). CC
 * exposes no "skip execution but return this as success" primitive for arbitrary
 * tools, so deny+reason is the closest available — with that ceiling.
 */
import { type ArgMatcher, matchesArgs } from "./arg-match.js";

/**
 * Declare a tool to intercept: deny its real execution with a block message.
 */
export interface ToolIntercept {
  /** The tool to intercept (e.g. `"Bash"`, `"WebFetch"`, `"Task"`, `"mcp__img__gen"`). */
  readonly tool: string;
  /**
   * Only intercept calls whose `input` matches (so you can intercept `git push`
   * while letting other `Bash` through). Omit to intercept every call to `tool`.
   */
  readonly when?: ArgMatcher;
  /**
   * The denial reason shown to the model when the call is intercepted. This is a
   * *block* message: the call is intercepted (prevented), NOT executed — so phrase
   * it as "this was prevented; don't retry", not "here's your result".
   * Defaults to {@link DEFAULT_INTERCEPT_REASON}.
   */
  readonly denyReason?: string;
}

/** The default denial reason — honest that the call was intercepted (prevented), NOT executed. */
export const DEFAULT_INTERCEPT_REASON =
  "testbud intercepted this tool call for testing — it was NOT executed. " +
  "Do not retry it; treat the tool as unavailable and continue.";

/** The decision for one tool call: intercept it (deny + reason), or let it run. */
export type InterceptDecision =
  | { readonly intercept: true; readonly denyReason: string }
  | { readonly intercept: false };

/**
 * Decide whether a tool call should be intercepted. Returns the first matching
 * intercept's denial reason (preventing real execution), or `{ intercept: false }`
 * to let the call run for real. Pure — the same logic `testbud hook-runtime intercept-tool`
 * runs.
 */
export function decideIntercept(
  toolName: string,
  input: unknown,
  intercepts: readonly ToolIntercept[],
): InterceptDecision {
  for (const i of intercepts) {
    if (i.tool !== toolName) continue;
    if (i.when && !matchesArgs(input, i.when)) continue;
    return {
      intercept: true,
      denyReason: i.denyReason ?? DEFAULT_INTERCEPT_REASON,
    };
  }
  return { intercept: false };
}

// ---------------------------------------------------------------------------
// Settings fragment — the PreToolUse hook registration
// ---------------------------------------------------------------------------

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The tool-name matcher for `tools`: each distinct name, regex-escaped, joined
 * by `|`, so no tool but these is matched. Pure.
 */
export function interceptToolsMatcher(tools: readonly string[]): string {
  return [...new Set(tools)].map(escapeRegex).join("|");
}

// ---------------------------------------------------------------------------
// The list file's text, which the hook process reads back (`./intercept-list.ts`)
// ---------------------------------------------------------------------------

type WireValue = string | number | boolean | { re: string; flags: string };
type WireMatcher = Record<string, WireValue>;

function encodeMatcher(m: ArgMatcher): WireMatcher {
  const out: WireMatcher = {};
  for (const [k, v] of Object.entries(m)) {
    out[k] = v instanceof RegExp ? { re: v.source, flags: v.flags } : v;
  }
  return out;
}

/**
 * Serialize an intercept list to the JSON text of the hook's list file.
 * RegExp matchers are encoded as `{ re, flags }` so they round-trip exactly (a
 * plain `JSON.stringify` would drop them to `{}`).
 */
export function serializeIntercepts(
  intercepts: readonly ToolIntercept[],
): string {
  return JSON.stringify(
    intercepts.map((i) => ({
      tool: i.tool,
      denyReason: i.denyReason,
      when: i.when ? encodeMatcher(i.when) : undefined,
    })),
  );
}
