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
 * ## What is flagged
 *
 * 1. **tool-typo** — a LITERAL bare token that is a close typo (edit distance ≤ 2)
 *    of a real built-in tool (`bash` → `Bash`). The names are the ones a hook sees (#1021).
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
 * 6. **permission-syntax** — `Bash(git commit*)`: a permission rule, which a
 *    matcher is not. It reads as a pattern that selects no `Bash` call.
 * 7. **no-tool-name** — the matcher, or one of its arms, needs a character no
 *    tool name can hold (`Edit, Write` where a comma is not a separator).
 *    Both are decided in `./unmatchable-matcher.ts`, on the harness's own
 *    reading of a matcher, and stay silent without its `toolNames` facts.
 * 8. **not-a-source** — on an event whose matcher selects a SOURCE rather than
 *    a tool (`SessionStart`: how the session started), a single name that is
 *    none of the event's sources. The kinds above run only on an event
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
import * as Option from "effect/Option";
import { uniqueBy } from "remeda";
import type { HarnessDialect } from "./dialect.js";
import {
  looksMcpIsh,
  mayNameOneTool,
  mcpProbes,
  nameIn,
  pinnedServer,
  realShapeProbes,
  recoverMcpServer,
  simpleProbe,
  spellingOf,
  type Spelling,
} from "./mcp-matcher.js";
import { compileHere, isMalformed } from "./matcher-language.js";
import { formOf, isWord, MATCH_ALL } from "./matcher-reach.js";
import { judgeSourceMatcher, matcherSubjectOf } from "./matcher-subjects.js";
import {
  closestHookTool,
  namesOf,
  selectsBuiltin,
  unmatchableFinding,
} from "./unmatchable-matcher.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Which matching failure was detected in the hook matcher string. */
export type HookMatcherKind =
  | "tool-typo"
  | "invalid-regex"
  | "permission-syntax"
  | "no-tool-name"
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
// Internal helpers
// ---------------------------------------------------------------------------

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
 * The shape half of the MCP check on a pattern: can it produce an MCP tool name
 * at all, and if so does it reach the ones that occur in the wild?
 */
function mcpPatternFinding(
  matcher: string,
  re: RegExp,
  spelling: Spelling,
): Untagged | null {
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
  if (!isWord(matcher) || !isBareToolToken(matcher)) return null;
  // It may be an MCP tool, which is no typo of a built-in one.
  const ref = dialect.mcpTool.read({
    token: matcher,
    servers: [],
    place: "model",
  });
  if (ref.kind !== "not-mcp") return null;
  if (namesOf(matcher, dialect).some((n) => selectsBuiltin(n, dialect)))
    return null;
  const near = closestHookTool(matcher, dialect);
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
  const spelling = spellingOf(dialect, declaredServers);
  // Alternation: the MCP and typo checks read one name, and a mixed set
  // (`mcp__x__y|Bash`) is legitimate, so only its unmatchable arms are judged.
  const single = !matcher.includes("|") && namesOf(matcher, dialect).length < 2;
  if (single && spelling !== null && looksMcpIsh(matcher, spelling))
    return (
      uncompilableOrNull(matcher, dialect) ??
      mcpFinding(matcher, spelling, { dialect, declaredServers })
    );
  const found =
    unmatchableFinding(matcher, dialect) ??
    uncompilableOrNull(matcher, dialect);
  return found ?? (single ? toolTypoFinding(matcher, dialect) : null);
}

/** Where a matcher is written: its harness and the servers the plugin declares. */
interface MatcherContext {
  readonly dialect: HarnessDialect;
  readonly declaredServers: readonly string[];
}

/** The checks on a matcher that means an MCP tool. */
function mcpFinding(
  matcher: string,
  spelling: Spelling,
  { dialect, declaredServers }: MatcherContext,
): Untagged | null {
  const form = formOf(matcher, dialect);
  const undeclared = () =>
    mcpUndeclaredFinding(matcher, declaredServers, spelling);
  // Compared by string equality, so only its shape can be checked.
  if (form.kind === "names")
    return form.names.every(
      (name) => name === "" || mayNameOneTool(name, spelling),
    )
      ? undeclared()
      : unreachableFinding(matcher, spelling);
  return Option.match(compileHere(form.source), {
    // The harness compiles it and this Node does not: nothing to try it with.
    onNone: () => null,
    onSome: (re) => mcpPatternFinding(matcher, re, spelling) ?? undeclared(),
  });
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
  switch (subject.kind) {
    case "tool-name":
      return matcherFinding(matcher, declaredServers, dialect);
    case "command-text":
      return uncompilableOrNull(matcher, dialect);
    case "source":
      return sourceFinding({ event, matcher }, subject.values, dialect);
  }
}

/** The finding for a matcher on an event whose matcher names a source. */
function sourceFinding(
  { event, matcher }: Pick<HookMatcherEntry, "event" | "matcher">,
  values: readonly string[],
  dialect: HarnessDialect,
): Untagged | null {
  const table = dialect.experimental_hookMatcherSubjects;
  const verdict = judgeSourceMatcher({ event, matcher }, values, table);
  if (verdict.kind === "pattern") return uncompilableOrNull(matcher, dialect);
  return verdict.kind === "dead"
    ? { matcher, kind: "not-a-source", message: verdict.message }
    : null;
}

/** A pattern the harness's own regex engine refuses. */
const uncompilableOrNull = (
  matcher: string,
  dialect: HarnessDialect,
): Untagged | null =>
  isMalformed(formOf(matcher, dialect)) ? invalidRegexFinding(matcher) : null;
