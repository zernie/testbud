/**
 * audit → the ONE read-vs-run decision. `audit` is a Lighthouse-style LOCAL
 * report: a deterministic READ by default — safe + identical on every OS, nothing
 * executes — NOT a CI step (CI uses `testbud lint`, the deterministic gate). The
 * executing checks (live MCP resolution, skill-firing trigger-rate)
 * run ONLY when there's a human to consent: at a TTY `audit` ASKS on every run
 * (only a no is remembered, in `.testbudrc.json` `audit.measure`, because a
 * remembered yes would run the next audit with nobody asked); headless (an agent / `--json` /
 * `--no-interactive` / a pipe) it stays a read + a one-line nudge — never hangs,
 * never silently executes. There is deliberately NO execution flag: automation
 * tests the harness through the `testbud` testing API + skills (the layered tiers),
 * not through the report verb. The IO (prompt / run / remember) lives in the CLI;
 * this is the pure decision + helpers.
 */
import type { Audience, Person } from "./core/audience.js";

// 🔴 `ModelEnv` / `hasModelAccess` / `isMeteredAccess` USED TO LIVE HERE, and
// their whole body was ONE harness's environment variables (`ANTHROPIC_API_KEY`,
// `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`) sitting in the module named for the
// harness-AGNOSTIC read-vs-run decision. They now live in
// `src/adapters/claude-code/model-access.ts` and are reached through
// `HarnessLiveDriver.access`, which every harness answers in its own terms.
//
// `local/no-harness-names` refuses `ANTHROPIC_` in any file outside the Claude
// Code adapter, so they cannot come back.

/** Why the executing checks were skipped (drives the "not run" nudge). */
export type ExecuteSkipReason =
  | "nothing" // no executable surface at all (no hooks / MCP / skills) — no nudge
  | "headless" // an agent / --json / non-interactive / a pipe — no human to consent
  | "remembered-no"; // a sticky .testbudrc choice said no

/**
 * What `audit` should do about the EXECUTING checks (battery + live MCP +
 * trigger-rate), as ONE bundle:
 * - `ask`  — interactive human + something to run + no remembered no: ask on
 *            this run. There is no `run`: a yes is never remembered.
 * - `skip` — stay a deterministic read; the `reason` drives a one-line nudge.
 */
export type ExecuteDecision =
  | { readonly kind: "ask"; readonly person: Person }
  | { readonly kind: "skip"; readonly reason: ExecuteSkipReason };

export interface ExecuteEnv {
  /** Is there ANY executable surface — runnable hooks, an own-repo MCP server, or
   *  a model-invocable skill? Nothing to run → never ask, never nudge. */
  readonly hasExecutable: boolean;
  /** Who can answer: nobody under `--json`, `--no-interactive` or without a terminal. */
  readonly audience: Audience;
  /** `.testbudrc.json` says `audit.measure: false`: the human declined before.
   *  A `true` there is not an input — see `staleMeasureWarning`. */
  readonly declined: boolean;
}

/**
 * Decide what `audit` does with the executing checks. Total + pure; the first
 * matching rule wins. There is NO execution flag — `audit` is a local report, so
 * the executing checks need a human to consent:
 *  1. nothing executable → skip "nothing" (a clean read; no nudge)
 *  2. headless (`--json` / `--no-interactive` / non-TTY — an agent, a pipe, CI) →
 *     skip "headless" (no one to ask; automation uses the `testbud` testing API)
 *  3. remembered no → skip "remembered-no"
 *  4. interactive human → ask (a no is remembered, a yes is not)
 */
export function decideExecute(o: ExecuteEnv): ExecuteDecision {
  if (!o.hasExecutable) return { kind: "skip", reason: "nothing" };
  if (o.audience.kind === "nobody") return { kind: "skip", reason: "headless" };
  if (o.declined) return { kind: "skip", reason: "remembered-no" };
  return { kind: "ask", person: o.audience };
}

/**
 * The one-line warning for a config that still says `audit.measure: true`.
 * Older versions wrote it after a yes; it is read without error and ignored,
 * because a remembered yes would run the next audit with nobody asked.
 * Null when there is nothing to warn about.
 */
export function staleMeasureWarning(
  measure: boolean | undefined,
): string | null {
  return measure === true
    ? "⚠ .testbudrc.json `audit.measure: true` is ignored: audit asks at a terminal on every run (delete the key to silence this)."
    : null;
}

/** What `audit` runs on a yes. Never your hooks: only a test you wrote does that. */
export const EXECUTING_CHECKS = "live MCP · skill firing";

/** The guide to testing a harness with the `testbud` testing API. */
export const HARNESS_TESTING_DOCS_URL =
  "https://github.com/zernie/testbud/blob/main/docs/harness-testing.md";

/**
 * The one-line "executing checks not run" nudge for a skipped read (the
 * no-silent-skips corollary). Returns null for `nothing` (nothing to run — not a
 * gap). There is no flag to point at — `audit` runs them only interactively, and
 * automation uses the `testbud` testing API.
 */
export function formatExecuteSkip(reason: ExecuteSkipReason): string | null {
  switch (reason) {
    case "nothing":
      return null;
    case "headless":
      return (
        `\nℹ Executing checks (${EXECUTING_CHECKS}) skipped: ` +
        "`audit` runs them only interactively (a terminal). For automation, test the " +
        `harness with the \`testbud\` testing API: ${HARNESS_TESTING_DOCS_URL}`
      );
    case "remembered-no":
      return (
        "\nℹ Executing checks not run (you disabled them: edit .testbudrc.json " +
        "`audit.measure` to re-enable)."
      );
  }
}

/**
 * {@link formatExecuteSkip} as the one short line the first screen of `audit`
 * prints: what was not run, and where automation goes instead (the docs URL
 * stays reachable without `--verbose`). Null for `nothing`.
 */
export function formatExecuteSkipHint(
  reason: ExecuteSkipReason,
): string | null {
  switch (reason) {
    case "nothing":
      return null;
    case "headless":
      return `\nℹ Executing checks run only interactively · for automation: ${HARNESS_TESTING_DOCS_URL}`;
    case "remembered-no":
      return "\nℹ Executing checks are off (`audit.measure` in .testbudrc.json)";
  }
}

/**
 * A starter `--prompts` file (the real `TriggerPromptSet` shape: bare skill name
 * → `{ prompts, irrelevant }`). One entry per triggerable skill, with TODO
 * placeholders the user replaces with real requests.
 */
export function scaffoldTriggerPrompts(skillNames: readonly string[]): string {
  const obj: Record<string, { prompts: string[]; irrelevant: string[] }> = {};
  for (const name of skillNames) {
    obj[name] = {
      prompts: [
        `TODO: a request that SHOULD trigger "${name}"`,
        `TODO: a differently-phrased request that should also trigger it`,
      ],
      irrelevant: [
        `TODO: an unrelated request that should NOT trigger "${name}"`,
      ],
    };
  }
  return JSON.stringify(obj, null, 2) + "\n";
}
