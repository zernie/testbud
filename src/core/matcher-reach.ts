/**
 * What a harness takes a hook matcher for, and whether it selects one tool. The
 * lint findings (`hookMatcherIssues`) and the guard sweep both read a matcher
 * here, so they cannot disagree about what fires (testbud#1550).
 */
import type { HarnessDialect } from "./dialect.js";
import type { HookMatcherForm } from "./matcher-facts.js";
import { tryOn } from "./matcher-language.js";
import { REGEX_META } from "./mcp-matcher.js";

/**
 * Match-all matchers the harness special-cases (and `*` isn't even a regex).
 *
 * 🔴 MEASURED, AND `**` IS NOT ONE OF THEM. It sat in this set on no evidence
 * while the table at the top of this file — the measured one — never listed it.
 * Against a real `claude` 2.1.263, one hook per run, marker file as the oracle,
 * 3 runs of each:
 *
 * | matcher | a `Bash` call | fired |
 * | ------- | ------------- | ----- |
 * | `*`     | `Bash`        | yes   |
 * | `.*`    | `Bash`        | yes   |
 * | `""`    | `Bash`        | yes   |
 * | `**`    | `Bash`        | NO    |
 *
 * The direction of that mistake is the expensive one: believing `**` selects
 * everything makes a guard registered under it come back "measured, allows
 * 0/7" — an ACCUSATION that a repo's guard let seven disasters through, when
 * the harness never invoked it once. The mirror image of scoring a hook that
 * could not start. `**` now falls through to the regex path, where it does not
 * compile, and both the sweep and the `hook-matcher` rule report a hook that
 * never fires. Pinned by `src/hook-matcher-delivery.test.ts` so the day Claude
 * Code starts honouring it, the claim goes red instead of quietly rotting.
 */
export const MATCH_ALL: ReadonlySet<string> = new Set(["", "*", ".*"]);

/** A matcher that holds no regex syntax. */
export const isWord = (matcher: string): boolean => !REGEX_META.test(matcher);

/**
 * What the harness takes a matcher for. Without the dialect's own reading: a
 * name when it holds no regex syntax, else a JavaScript regex.
 */
export function formOf(
  matcher: string,
  { experimental_hookMatcherSubjects: table }: HarnessDialect,
): HookMatcherForm {
  if (table?.toolNames !== undefined)
    return table.toolNames.readMatcher(matcher);
  return isWord(matcher)
    ? { kind: "names", names: [matcher] }
    : { kind: "pattern", source: matcher, syntax: "javascript" };
}

/**
 * How a matcher relates to one tool call — the answer a boolean could not carry.
 *
 * - `"selects"` — the harness spawns the hook for this call.
 * - `"misses"` — it does not, because the matcher names something else.
 * - `"uncompilable"` — it does not, because the harness cannot BUILD the matcher.
 * - `"unread"` — not known: the harness compiles regex syntax this Node does not.
 *
 * Only `selects` lets a caller run the hook as the harness would.
 */
export type MatcherReach = "selects" | "misses" | "uncompilable" | "unread";

/**
 * Would this matcher select a call to `tool` — i.e. does the harness spawn the
 * hook at all? `hookMatcherIssues` judges a matcher, this one applies it, both by the
 * harness's own reading (`HookToolNames.readMatcher`).
 *
 * An absent matcher and a match-all select every tool: that is what the harness
 * does, so it states a fact. An uncompilable matcher does not: the harness
 * spawns nothing for it, and "selects" would hand a battery to a hook that never
 * runs and score an unconditional deny as a full pass.
 *
 * @param matcher - the registration's matcher, or `null` when it declares none.
 * @param tool - the tool as a hook event names it, e.g. `"Bash"`.
 * @param dialect - the harness the hook is registered in.
 */
export function hookMatcherReach(
  matcher: string | null,
  tool: string,
  dialect: HarnessDialect,
): MatcherReach {
  if (matcher === null || MATCH_ALL.has(matcher)) return "selects";
  const verdict = tryOn(formOf(matcher, dialect), tool);
  return verdict === "malformed" ? "uncompilable" : verdict;
}
