/**
 * Hook-matcher verification — the cross-referencing moat applied to the MATCHER
 * string inside a hook registration. A hook fires only when its `matcher` selects
 * the tool name the harness emits; a typo or an unmatchable pattern silently
 * prevents the hook from ever running — exactly the FALSE CONFIDENCE failure the
 * compiled-hooks design exists to eliminate (research/hook-pain-points.md).
 *
 * ## The matching semantics this detector models (MEASURED, not assumed)
 *
 * A matcher is NOT a literal tool name — it is a pattern. Measured against the
 * real `claude` CLI (2.1.226) with the scripted mock model, one hook per run,
 * marker file as the oracle:
 *
 * | matcher              | tool called                                     | fired |
 * | -------------------- | ----------------------------------------------- | ----- |
 * | `Write`              | `Write`                                         | yes   |
 * | `Writ` / `rit`       | `Write`                                         | NO    |
 * | `rit.`               | `Write`                                         | yes   |
 * | `W(rit)e`            | `Write`                                         | yes   |
 * | `mcp__.*`            | `mcp__some_server__list_events`                 | yes   |
 * | `mcp__.*__.*`        | `mcp__some_server__list_events`                 | yes   |
 * | `mcp__[^_]+__[^_]+`  | `mcp__some_server__list_events`                 | NO    |
 * | `mcp__[^_]+__[^_]+`  | `mcp__4f54037d-…-6130f3da1ef8__list_events`      | yes   |
 * | `mcp__\w+__\w+`      | `mcp__some_server__list_events`                 | yes   |
 * | `mcp__\w+__\w+`      | `mcp__4f54037d-…-6130f3da1ef8__list_events`      | NO    |
 *
 * Two facts follow, and the detector encodes exactly these:
 *
 * 1. A matcher with NO regex metacharacter is matched by STRING EQUALITY
 *    (`rit` does not fire on `Write`, though it is a substring).
 * 2. A matcher WITH metacharacters is matched as an UNANCHORED regex
 *    (`rit.` fires on `Write`; `mcp__[^_]+__[^_]+` fires on the hyphenated
 *    server because `[^_]+` only has to reach *into* the tool segment).
 *
 * ## What is flagged (five kinds)
 *
 * 1. **tool-typo** — a LITERAL bare token that is a close typo (edit distance ≤ 2)
 *    of a real built-in tool (`bash` → `Bash`). Reuses `closestTool`.
 * 2. **invalid-regex** — the matcher does not COMPILE. A dead hook no other check
 *    catches, and its own finding rather than a silent skip.
 * 3. **mcp-form** — an MCP-ish matcher that can match NO MCP tool name at all:
 *    a literal the dialect does not read as one MCP tool (`mcp_memory_search`),
 *    or a pattern that matches none of the synthetic probes (`mcp_memory_*`).
 * 4. **mcp-narrow** — an MCP-ish pattern that DOES fire, but not on the server
 *    naming that occurs in the wild. `mcp__[^_]+__[^_]+` cannot cross the `_` in
 *    `Google_Calendar`; `mcp__\w+__\w+` cannot cross the `-` in the uuid form —
 *    and the SAME server appears both ways in different sessions. This is a real
 *    gap but it is NOT "never fires", and the message says so.
 * 5. **mcp-undeclared** — a matcher pinning a literal `mcp__<server>__…` the
 *    plugin doesn't declare. Gated exactly like `mcp-tool-resolves`.
 * 6. **not-a-source** — on an event whose matcher selects a SOURCE rather than
 *    a tool (`SessionStart`: how the session started), a single name that is
 *    none of the event's sources. The five kinds above run only on an event
 *    whose matcher is a tool name; the dialect says which is which
 *    (`./matcher-subjects.ts`, #1124).
 *
 * ## Why patterns are validated by PROBING, not by shape
 *
 * The server segment is not stable: the same Google Calendar server is
 * `mcp__Google_Calendar__list_events` in one session and
 * `mcp__4f54037d-…__list_events` in another, so a hook keyed to one literal id
 * dies silently when the id changes — patterns are the CORRECT authoring form.
 * Validating a pattern against the literal shape therefore inverts the verdict:
 * it rejected `mcp__.*` (fires on everything) and accepted `mcp__[^_]+__[^_]+`
 * (fires on nothing with an underscored server). So a pattern is instead COMPILED
 * and run against synthetic probes — including a probe whose server segment holds
 * an underscore and one whose server segment holds hyphens, because both occur.
 * Probes are also DERIVED from the matcher's own literal segments, so a correctly
 * server-scoped `mcp__memory__.*` is never called unreachable (#131).
 *
 * FP-SAFE, unchanged in spirit: a match-all (`*`, `.*`, `**`, empty) or an
 * ALTERNATION (`Edit|Write`) is skipped — each arm of an alternation would have
 * to be judged separately, and a mixed arm set is legitimate. A non-MCP token
 * carrying regex/glob syntax is skipped too (it is a pattern over built-in tool
 * names, not a name).
 *
 * The examples here are Claude Code's. How an MCP tool is spelled comes from the
 * dialect (`mcpTool`), probes and advice included; a harness whose MCP names
 * have no prefix gets no MCP findings, since nothing says a matcher means one.
 *
 * Pure + ONE detector reused by `scan` + the `hook-matcher` lint rule
 * (one-detector-no-drift). The dialect is injected (core ⊄ adapter).
 */
import { uniqueBy } from "remeda";
import type { HarnessDialect } from "./dialect.js";
import { closestTool } from "./tool-contract.js";
import {
  looksMcpIsh,
  mayNameOneTool,
  mcpProbes,
  nameIn,
  pinnedServer,
  realShapeProbes,
  recoverMcpServer,
  REGEX_META,
  simpleProbe,
  spellingOf,
  type Spelling,
} from "./mcp-matcher.js";
import { judgeSourceMatcher, matcherSubjectOf } from "./matcher-subjects.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Which matching failure was detected in the hook matcher string. */
export type HookMatcherKind =
  | "tool-typo"
  | "invalid-regex"
  | "mcp-form"
  | "mcp-narrow"
  | "mcp-undeclared"
  | "not-a-source";

/** A single hook registration entry — its file, event and matcher string. */
export interface HookMatcherEntry {
  /**
   * The file the registration is written in, relative to the scanned root
   * (`LoadedPlugin.hooksFile`): carried from the loader, never guessed from
   * the layout, so a plugin's `hooks/hooks.json` is never reported as a
   * settings file.
   */
  readonly path: string;
  /**
   * The event it registers under. On a finding: the first, when one matcher
   * on several events of one file says the same thing.
   */
  readonly event: string;
  /** The matcher string exactly as written. */
  readonly matcher: string;
}

/**
 * One finding for a hook matcher that doesn't fire the way it reads, with
 * the registration it was read from, so a reader can find it in its file.
 */
export interface HookMatcherFinding extends HookMatcherEntry {
  /** Which class of error was detected. */
  readonly kind: HookMatcherKind;
  /**
   * The corrected matcher when the intent is recoverable (e.g. `Bash` for
   * `bash`, `mcp__memory__.*` for `mcp_memory_*`). Absent when the server
   * segment can't be recovered from a malformed MCP form.
   *
   * INVARIANT (property-tested): a suggestion, fed back through this detector,
   * produces no finding — the advice converges in one step.
   */
  readonly suggestion?: string;
  /** A ready-to-show, actionable message. */
  readonly message: string;
}

/** What a matcher finding says before it is tagged with its registration's file and event. */
type Untagged = Omit<HookMatcherFinding, "event" | "path">;

// ---------------------------------------------------------------------------
// Match-all matchers
// ---------------------------------------------------------------------------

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
const MATCH_ALL = new Set(["", "*", ".*"]);

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** A matcher with no metacharacter is compared by string equality (measured). */
function isLiteralMatcher(matcher: string): boolean {
  return !REGEX_META.test(matcher);
}

/** Compile a matcher, or null when the regex engine rejects it. */
function compileMatcher(matcher: string): RegExp | null {
  try {
    return new RegExp(matcher);
  } catch {
    return null;
  }
}

/**
 * Whether a NON-MCP token should be inspected as a possible tool-name typo. We
 * only inspect a single bare token that could plausibly BE a tool name; regex /
 * glob syntax means it is a pattern over tool names, not one. Conservative by
 * design: an unrecognized form → skip, never flag.
 */
function isBareToolToken(token: string): boolean {
  if (token.includes("(") || token.includes(")")) return false;
  if (token.includes("[")) return false;
  if (token.startsWith("^") || token.endsWith("$")) return false;
  if (token.startsWith(".*")) return false;
  if (token.endsWith(".*") || token.endsWith("*")) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Finding builders
// ---------------------------------------------------------------------------

/** The matcher can match NO MCP tool name — the hook is dead. */
function unreachableFinding(matcher: string, spelling: Spelling): Untagged {
  const server = recoverMcpServer(matcher, spelling);
  const suggestion =
    server === null ? undefined : nameIn(spelling, server, ".*");
  const form = nameIn(spelling, "<server>", "<tool>");
  const hint =
    suggestion === undefined
      ? ` Use the form \`${form}\`, or a pattern that produces it.`
      : ` Did you mean "${suggestion}"?`;
  return {
    matcher,
    kind: "mcp-form",
    ...(suggestion === undefined ? {} : { suggestion }),
    message: `Hook matcher "${matcher}" matches no MCP tool name — MCP tools are named \`${form}\`, so this hook never fires.${hint}`,
  };
}

/**
 * The matcher fires on some MCP tools but misses real-world server naming. The
 * message names the probes it actually misses — not the whole corpus — so the
 * finding is checkable rather than a vague "too narrow".
 */
function narrowFinding(
  matcher: string,
  missed: readonly string[],
  spelling: Spelling,
): Untagged {
  // The widest correct matcher: what a too-narrow one should become.
  const wide = nameIn(spelling, ".*", ".*");
  const seen = (server: string): string => nameIn(spelling, server, "…");
  const names = missed.map((m) => `"${m}"`).join(" or ");
  return {
    matcher,
    kind: "mcp-narrow",
    suggestion: wide,
    message: `Hook matcher "${matcher}" fires on some MCP tools but not on ${names} — real server segments contain "_" and "-" (the same server appears as \`${seen("Google_Calendar")}\` in one session and \`${seen("<uuid>")}\` in another), so this matcher silently skips them. Did you mean "${wide}"?`,
  };
}

/** The matcher isn't a regex the engine accepts — it can never match. */
function invalidRegexFinding(matcher: string): Untagged {
  return {
    matcher,
    kind: "invalid-regex",
    message: `Hook matcher "${matcher}" is not a valid regular expression — the harness can't compile it, so the hook never fires.`,
  };
}

// ---------------------------------------------------------------------------
// Per-matcher checks
// ---------------------------------------------------------------------------

/**
 * The shape half of the MCP check: can this matcher produce an MCP tool name at
 * all, and if so does it reach the ones that occur in the wild? `re` is null for
 * a literal matcher (compared by string equality, so only the shape can be
 * checked).
 */
function mcpShapeFinding(
  matcher: string,
  re: RegExp | null,
  spelling: Spelling,
): Untagged | null {
  if (re === null)
    return mayNameOneTool(matcher, spelling)
      ? null
      : unreachableFinding(matcher, spelling);
  if (!mcpProbes(matcher, spelling).some((p) => re.test(p)))
    return unreachableFinding(matcher, spelling);
  return tooNarrow(matcher, re, spelling);
}

/**
 * The narrowness check applies only to a matcher meant to be GENERIC: one that
 * pins no literal server yet matches the simplest MCP name. A matcher scoped to
 * one server (or to specific tools) is narrow ON PURPOSE — never flag it.
 */
function tooNarrow(
  matcher: string,
  re: RegExp,
  spelling: Spelling,
): Untagged | null {
  const generic =
    pinnedServer(matcher, spelling) === null && re.test(simpleProbe(spelling));
  if (!generic) return null;
  const missed = realShapeProbes(spelling).filter((p) => !re.test(p));
  return missed.length === 0 ? null : narrowFinding(matcher, missed, spelling);
}

/**
 * The resolution half: a matcher pinning a literal server the plugin doesn't
 * declare can't fire. Gated EXACTLY like `mcp-tool-resolves` — no declared set →
 * silent (the server may be user-global), built-ins allowlisted, a name that does
 * not say its server skipped.
 */
function mcpUndeclaredFinding(
  matcher: string,
  declaredServers: readonly string[],
  spelling: Spelling,
): Untagged | null {
  if (declaredServers.length === 0) return null;
  const server = pinnedServer(matcher, spelling)?.server ?? null;
  if (server === null || spelling.servers.includes(server)) return null;
  return {
    matcher,
    kind: "mcp-undeclared",
    message: `Hook matcher "${matcher}" references MCP server "${server}", which the plugin doesn't declare (declared: ${declaredServers.join(", ")}) — the hook can't fire.`,
  };
}

/** A literal bare token that is a close typo of a real built-in tool. */
function toolTypoFinding(
  matcher: string,
  dialect: HarnessDialect,
): Untagged | null {
  if (!isBareToolToken(matcher)) return null;
  // It may be an MCP tool, which is no typo of a built-in one.
  const ref = dialect.mcpTool.read({
    token: matcher,
    servers: [],
    place: "model",
  });
  if (ref.kind !== "not-mcp") return null;
  if (new Set(dialect.builtinAgentTools).has(matcher)) return null;
  const near = closestTool(matcher, dialect);
  if (near === null) return null; // far/unknown → likely a plugin tool, not a typo
  return {
    matcher,
    kind: "tool-typo",
    suggestion: near,
    message: `Hook matcher "${matcher}" doesn't match any built-in tool — the hook silently never fires. Did you mean "${near}"?`,
  };
}

/** The whole per-matcher decision. Null when the matcher is fine (or skipped). */
function matcherFinding(
  matcher: string,
  declaredServers: readonly string[],
  dialect: HarnessDialect,
): Untagged | null {
  if (MATCH_ALL.has(matcher)) return null;
  // Alternation: each arm would have to be judged on its own, and a mixed set
  // (`mcp__x__y|Bash`) is legitimate — skip, same don't-cry-wolf discipline.
  if (matcher.includes("|")) return null;
  const literal = isLiteralMatcher(matcher);
  const re = literal ? null : compileMatcher(matcher);
  if (!literal && re === null) return invalidRegexFinding(matcher);
  const spelling = spellingOf(dialect, declaredServers);
  if (spelling !== null && looksMcpIsh(matcher, spelling))
    return (
      mcpShapeFinding(matcher, re, spelling) ??
      mcpUndeclaredFinding(matcher, declaredServers, spelling)
    );
  return literal ? toolTypoFinding(matcher, dialect) : null;
}

// ---------------------------------------------------------------------------
// Public detector
// ---------------------------------------------------------------------------

/**
 * Verify hook-matcher strings for the ways a matcher fails to fire as written.
 * Returns one {@link HookMatcherFinding} per offending entry. De-duplicates
 * repeated matchers. Returns `[]` when every matcher is FP-safe to skip or is
 * correct.
 */
export function hookMatcherIssues(
  entries: readonly HookMatcherEntry[],
  declaredServers: readonly string[],
  dialect: HarnessDialect,
): HookMatcherFinding[] {
  const findings = entries.flatMap((entry) => {
    const found = entryFinding(entry, declaredServers, dialect);
    return found === null ? [] : [{ ...entry, ...found }];
  });
  // De-dupe by what is said, within one file: one matcher on two tool events
  // is one finding, and the same matcher in two files is two.
  return uniqueBy(findings, (f) => JSON.stringify([f.path, f.message]));
}

/** The finding for one registration, read by what its event's matcher selects. */
function entryFinding(
  { event, matcher }: HookMatcherEntry,
  declaredServers: readonly string[],
  dialect: HarnessDialect,
): Untagged | null {
  const table = dialect.experimental_hookMatcherSubjects;
  const subject = matcherSubjectOf(table, event);
  if (subject === null || MATCH_ALL.has(matcher)) return null;
  if (subject.kind === "tool-name")
    return matcherFinding(matcher, declaredServers, dialect);
  const verdict = judgeSourceMatcher({ event, matcher }, subject.values, table);
  if (verdict.kind === "pattern") return uncompilableOrNull(matcher);
  return verdict.kind === "dead"
    ? { matcher, kind: "not-a-source", message: verdict.message }
    : null;
}

/** A pattern on a source event: reported only when it cannot compile. */
function uncompilableOrNull(matcher: string): Untagged | null {
  return isLiteralMatcher(matcher) || compileMatcher(matcher) !== null
    ? null
    : invalidRegexFinding(matcher);
}

/**
 * How a matcher relates to one tool call — the answer a boolean could not carry.
 *
 * - `"selects"` — the harness spawns the hook for this call.
 * - `"misses"` — it does not, because the matcher names something else.
 * - `"uncompilable"` — it does not, because the harness cannot BUILD the matcher.
 *
 * The last two both mean "the hook does not run", and a caller that only asks
 * `=== "selects"` still lands on the safe answer; they are separate because only
 * the third is a DEFECT worth naming in a report.
 */
export type MatcherReach = "selects" | "misses" | "uncompilable";

/**
 * Would this matcher select a call to `tool` — i.e. does the harness spawn the
 * hook at all?
 *
 * The same two MEASURED facts the module header pins, asked as a question rather
 * than as a defect: on a harness whose matchers are tool names (Claude Code), a
 * matcher with no regex metacharacter is compared by string EQUALITY and one
 * with metacharacters is an UNANCHORED regex. It lives here and not in the
 * caller so those semantics have one home (one-detector-no-drift) —
 * `hookMatcherIssues` judges a matcher, this one applies it.
 *
 * FAIL-OPEN WHERE THE HARNESS IS, AND NOT ONE STEP FURTHER. An absent matcher or
 * a match-all really does select every tool, so answering `"selects"` there
 * states a fact — the same direction `decideHookCondition`
 * (`core/hook-condition.ts`) fails open, and for the same reason it gives: where
 * Claude Code cannot tell, it RUNS the hook, so mirroring it can only ever add a
 * run, never invent a skip.
 *
 * 🔴 THAT REASONING DOES NOT REACH AN UNCOMPILABLE MATCHER, and this function
 * used to apply it there anyway. `Bash(` is what the `invalid-regex` finding
 * above already reports as "the harness can't compile it, so the hook never
 * fires" — the harness fails CLOSED. Answering `"selects"` therefore does not
 * add a run the harness makes, it MANUFACTURES one: a caller feeds the hook a
 * battery it would never have been handed, and an unconditional-deny body scores
 * a full pass for a hook that cannot run. That is the false-confidence class
 * this module exists to remove, so an uncompilable matcher gets its own answer
 * and the caller declines to score it.
 *
 * @param matcher - the registration's matcher, or `null` when it declares none.
 * @param tool - the tool named by the call, e.g. `"Bash"`.
 * @param style - the active harness's `HookProtocol.matcherStyle`. `"exact"`
 *   (the default, Claude Code) applies the literal-equality rule above;
 *   `"regex"` (Codex) compiles EVERY matcher, so `ash` matches `Bash` and the
 *   glob spellings `*` / `**` — which are Claude Code's documented match-all,
 *   not regexes — come back `"uncompilable"` rather than being assumed to be
 *   special-cased by a harness nobody measured.
 */
export function hookMatcherReach(
  matcher: string | null,
  tool: string,
  style: "exact" | "regex" = "exact",
): MatcherReach {
  if (matcher === null || matcher === "") return "selects";
  if (style === "exact") {
    if (MATCH_ALL.has(matcher)) return "selects";
    if (isLiteralMatcher(matcher))
      return matcher === tool ? "selects" : "misses";
  }
  const re = compileMatcher(matcher);
  if (re === null) return "uncompilable";
  return re.test(tool) ? "selects" : "misses";
}
