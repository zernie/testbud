/**
 * What a hook matcher for MCP tools in general leaves out. Where the hook's own
 * session starts declared servers, their names are tried; where it starts none,
 * names seen in the wild are. Either way a miss is advice: whether the matcher
 * was MEANT for every server, only its author knows. A pattern with an exception
 * in it (`mcp__(?!internal__).*`) says it is not, so nothing is said of one.
 */
import {
  nameIn,
  pinnedServer,
  realShapeProbes,
  simpleProbe,
  type Spelling,
} from "./mcp-matcher.js";
import { namesAnException } from "./matcher-language.js";

/** A pattern that leaves MCP tools out, as a finding of `./hook-matcher.ts` holds it. */
interface NarrowFinding {
  readonly matcher: string;
  readonly kind: "mcp-narrow" | "mcp-misses-declared";
  readonly suggestion: string;
  readonly message: string;
}

/** How MCP tools are named here, and the servers the hook's own session starts. */
export interface McpNames {
  readonly spelling: Spelling;
  readonly declared: readonly string[];
}

/** A server declared here is out of the reach of a matcher that pins no server. */
function missesDeclaredFinding(
  matcher: string,
  missed: readonly string[],
  spelling: Spelling,
): NarrowFinding {
  const wide = nameIn(spelling, ".*", ".*");
  const names = missed.map((s) => `"${s}"`).join(", ");
  return {
    matcher,
    kind: "mcp-misses-declared",
    suggestion: wide,
    message: `Hook matcher "${matcher}" never fires for the tools of ${names}, declared here: the pattern does not match the name. If the hook is for every server, use "${wide}".`,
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
): NarrowFinding {
  // The widest correct matcher: what a too-narrow one should become.
  const wide = nameIn(spelling, ".*", ".*");
  const seen = (server: string): string => nameIn(spelling, server, "…");
  const names = missed.map((m) => `"${m}"`).join(" or ");
  return {
    matcher,
    kind: "mcp-narrow",
    suggestion: wide,
    message: `Hook matcher "${matcher}" fires on some MCP tools but not on ${names} — real server segments contain "_" and "-" (the same server appears as \`${seen("Google_Calendar")}\` in one session and \`${seen("<uuid>")}\` in another), so this matcher skips such a server if you have one. Did you mean "${wide}"?`,
  };
}

/** One that pins no literal server and names no exception, yet matches the simplest MCP name. */
const isGeneric = (
  matcher: string,
  re: Readonly<RegExp>,
  spelling: Spelling,
): boolean =>
  pinnedServer(matcher, spelling) === null &&
  !namesAnException(matcher) &&
  re.test(simpleProbe(spelling));

/**
 * What a generic pattern leaves out. A matcher scoped to one server, or to
 * specific tools, is narrow ON PURPOSE: never flagged.
 */
export function narrowMatcherFinding(
  matcher: string,
  re: Readonly<RegExp>,
  { spelling, declared }: McpNames,
): NarrowFinding | null {
  if (!isGeneric(matcher, re, spelling)) return null;
  const [names, say] =
    declared.length > 0
      ? [
          declared.filter((s) => !re.test(nameIn(spelling, s, "tool"))),
          missesDeclaredFinding,
        ]
      : [realShapeProbes(spelling).filter((p) => !re.test(p)), narrowFinding];
  return names.length === 0 ? null : say(matcher, names, spelling);
}
