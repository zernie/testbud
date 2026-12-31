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
 * 3. **mcp-form** — an MCP-ish matcher the harness compares by equality, and
 *    does not read as one MCP tool (`mcp_memory_search`). An MCP-ish PATTERN is
 *    called dead only by what its language says (`./unmatchable-matcher.ts`).
 *    **mcp-unlikely** — a pattern that matches none of the synthetic probes
 *    (`mcp_memory_.*`). Some server may still have a name it matches, so it is
 *    said as a likely slip and never as a dead hook (#1716).
 * 4. **mcp-narrow** — an MCP-ish pattern that DOES fire, but not on the server
 *    naming that occurs in the wild. `mcp__[^_]+__[^_]+` cannot cross the `_` in
 *    `Google_Calendar`; `mcp__\w+__\w+` cannot cross the `-` in the uuid form —
 *    and the SAME server appears both ways in different sessions. This is a real
 *    gap but it is NOT "never fires", and the message says so. Asked only where
 *    the repository declares no server; where it does, those names are tried
 *    instead, and one the pattern misses is **mcp-misses-declared**.
 * 5. **mcp-other-name** / **mcp-undeclared** — a matcher pinning a declared
 *    server by a name its tools do not carry, or one declared nowhere here
 *    (`./matcher-server.ts`).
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
  mcpServersInToolNames,
  ownServersInToolNames,
} from "./mcp-run-names.js";
import { mcpServerFinding, type MatcherContext } from "./matcher-server.js";
import {
  looksMcpIsh,
  mayNameOneTool,
  mcpProbes,
  nameIn,
  recoverMcpServer,
  spellingOf,
  type Spelling,
} from "./mcp-matcher.js";
import { type McpNames, narrowMatcherFinding } from "./narrow-matcher.js";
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
  /** No MCP tool name we tried matches; one we did not think of may. */
  | "mcp-unlikely"
  /** It reaches some MCP tools; whether it misses one the user has is not known. */
  | "mcp-narrow"
  /** It pins no server, and misses one declared here; whether on purpose is not known. */
  | "mcp-misses-declared"
  /** A declared server, by a name its tools do not carry. */
  | "mcp-other-name"
  /** The hook fires only for people who have the server. */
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
function unreachableFinding(
  matcher: string,
  spelling: Spelling,
  kind: "mcp-form" | "mcp-unlikely",
): Untagged {
  const server = recoverMcpServer(matcher, spelling);
  const suggestion =
    server === null ? undefined : nameIn(spelling, server, ".*");
  const form = nameIn(spelling, "<server>", "<tool>");
  const hint =
    suggestion === undefined
      ? ` Use the form \`${form}\`, or a pattern that produces it.`
      : ` Did you mean "${suggestion}"?`;
  const named = `MCP tools are named \`${form}\``;
  const problem = {
    "mcp-form": `matches no MCP tool name — ${named}, so this hook never fires.`,
    "mcp-unlikely": `may match no MCP tool name — ${named}, and none that testbud tried matches.`,
  }[kind];
  return {
    matcher,
    kind,
    ...(suggestion === undefined ? {} : { suggestion }),
    message: `Hook matcher "${matcher}" ${problem}${hint}`,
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
  names: McpNames,
): Untagged | null {
  if (!mcpProbes(matcher, names.spelling).some((p) => re.test(p)))
    return unreachableFinding(matcher, names.spelling, "mcp-unlikely");
  return narrowMatcherFinding(matcher, re, names);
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
  context: MatcherContext,
): Untagged | null {
  const { dialect, around } = context;
  if (MATCH_ALL.has(matcher)) return null;
  const servers = mcpServersInToolNames(around.declared, dialect);
  const spelling = spellingOf(dialect, servers);
  // Alternation: the MCP and typo checks read one name, and a mixed set
  // (`mcp__x__y|Bash`) is legitimate, so only its unmatchable arms are judged.
  const single = !matcher.includes("|") && namesOf(matcher, dialect).length < 2;
  if (single && spelling !== null && looksMcpIsh(matcher, spelling))
    return (
      uncompilableOrNull(matcher, dialect) ??
      mcpFinding(matcher, spelling, context)
    );
  const found =
    unmatchableFinding(matcher, dialect) ??
    uncompilableOrNull(matcher, dialect);
  return found ?? (single ? toolTypoFinding(matcher, dialect) : null);
}

/** The checks on a matcher that means an MCP tool. */
function mcpFinding(
  matcher: string,
  spelling: Spelling,
  context: MatcherContext,
): Untagged | null {
  const form = formOf(matcher, context.dialect);
  const resolution = () => mcpServerFinding(matcher, spelling, context);
  // Compared by string equality, so only its shape can be checked.
  if (form.kind === "names")
    return form.names.every(
      (name) => name === "" || mayNameOneTool(name, spelling),
    )
      ? resolution()
      : unreachableFinding(matcher, spelling, "mcp-form");
  return (
    // Dead by what its language says; past this line a miss proves nothing.
    unmatchableFinding(matcher, context.dialect) ??
    Option.match(compileHere(form.source), {
      // The harness compiles it and this Node does not: nothing to try it with.
      onNone: () => null,
      onSome: (re) =>
        mcpPatternFinding(matcher, re, {
          spelling,
          declared: ownServersInToolNames(context.around, context.dialect),
        }) ?? resolution(),
    })
  );
}

// ---------------------------------------------------------------------------
// Public detector
// ---------------------------------------------------------------------------

/**
 * Verify hook-matcher strings for the ways a matcher fails to fire as written.
 * Returns one {@link HookMatcherFinding} per offending entry. De-duplicates
 * repeated matchers. Returns `[]` when every matcher is FP-safe to skip or is
 * correct. `around` says whose hooks the entries are, so a plugin's and a
 * project's are asked about apart.
 */
export function hookMatcherIssues(
  entries: readonly HookMatcherEntry[],
  around: MatcherContext["around"],
  dialect: HarnessDialect,
): HookMatcherFinding[] {
  const findings = entries.flatMap((entry) => {
    const found = entryFinding(entry, { around, dialect });
    return found === null ? [] : [{ ...entry, ...found }];
  });
  // De-dupe by what is said, within one file: one matcher on two tool events
  // is one finding, and the same matcher in two files is two.
  return uniqueBy(findings, (f) => JSON.stringify([f.path, f.message]));
}

/** The finding for one registration, read by what its event's matcher selects. */
function entryFinding(
  { event, matcher }: HookMatcherEntry,
  context: MatcherContext,
): Untagged | null {
  const { dialect } = context;
  const table = dialect.experimental_hookMatcherSubjects;
  const subject = matcherSubjectOf(table, event);
  if (subject === null || MATCH_ALL.has(matcher)) return null;
  switch (subject.kind) {
    case "tool-name":
      return matcherFinding(matcher, context);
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
