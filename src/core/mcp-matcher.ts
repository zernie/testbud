/**
 * What a hook matcher says about MCP tools, read with the harness's own spelling
 * of them (`HarnessDialect.mcpTool`): whether it means one, which server it
 * pins, the names to try it on, and what a mistyped one meant. The verdicts are
 * `hook-matcher.ts`'s. Pure; the examples are Claude Code's.
 */
import type { HarnessDialect } from "./dialect.js";
import type { McpToolNames } from "./mcp-names.js";

// ─── what the harness writes around the names ─────────────────────────────────

/** `<prefix><server><separator><tool>`, e.g. `mcp__` and `__`. */
interface McpAffixes {
  readonly prefix: string;
  readonly separator: string;
}

// Two names no harness could add to its spelling by itself.
const SERVER = "serverseg";
const TOOL = "toolseg";

/**
 * The prefix and the separator of a tool's name at run time, which is what a
 * matcher is tested against, or `null`
 * when a name does not show an MCP tool for what it is: it has no prefix, or
 * does not put the server before the tool.
 */
function mcpAffixesOf(names: McpToolNames): McpAffixes | null {
  const name = names.name({ server: SERVER, tool: TOOL, place: "model" });
  const at = name.indexOf(SERVER);
  if (at < 1 || !name.endsWith(TOOL)) return null;
  const separator = name.slice(at + SERVER.length, -TOOL.length);
  return separator === "" ? null : { prefix: name.slice(0, at), separator };
}

/** How the harness spells MCP tools, with what it writes around their names. */
export interface Spelling extends McpAffixes {
  readonly names: McpToolNames;
  /** The servers a name is split after: the declared and the built-in ones. */
  readonly servers: readonly string[];
}

/** An MCP tool name of the harness; either half may be a pattern. */
export const nameIn = (
  { names }: Pick<Spelling, "names">,
  server: string,
  tool: string,
): string => names.name({ server, tool, place: "model" });

/**
 * A token starts with the prefix's word (`mcp`) followed by a separator — it is
 * trying to be an MCP tool reference, whether or not it succeeds. The anchors
 * are tolerated so an ANCHORED pattern (`^mcp__srv$`, which cannot reach the
 * tool segment) is judged as MCP rather than skipped as an unknown built-in.
 */
export function looksMcpIsh(token: string, { prefix }: McpAffixes): boolean {
  const word = /^[A-Za-z0-9]*/.exec(prefix)?.[0] ?? "";
  const start = withoutAnchors(token);
  const ends = ["_", "-", prefix.charAt(word.length)];
  return ends.some((end) => startsWithAnyCase(start, word + end));
}

const startsWithAnyCase = (text: string, start: string): boolean =>
  text.toLowerCase().startsWith(start.toLowerCase());

/** The dialect's spelling, or null when its MCP names have no prefix to tell by. */
export function spellingOf(
  { mcpTool: names, knownMcpServers = [] }: HarnessDialect,
  declared: readonly string[],
): Spelling | null {
  const affixes = mcpAffixesOf(names);
  return affixes === null
    ? null
    : { ...affixes, names, servers: [...declared, ...knownMcpServers] };
}

// ─── reading a matcher ────────────────────────────────────────────────────────

/** Regex metacharacters — their presence is what makes a matcher a PATTERN. */
export const REGEX_META = /[\\^$.*+?()[\]{}|]/;

/**
 * Strip the regex anchors so an anchored matcher (`^mcp__memory__.*$`) is read
 * structurally the same as its unanchored twin. The anchors stay in the compiled
 * regex — this is only for reading the matcher's literal segments.
 */
function withoutAnchors(matcher: string): string {
  return matcher.replace(/^\^/, "").replace(/\$$/, "");
}

/** The part of a matcher before its first metacharacter, anchors aside. */
const literalHead = (matcher: string): string =>
  withoutAnchors(matcher).split(REGEX_META)[0];

/**
 * The server a matcher pins: `null` when it pins none (a pattern there), or a
 * reference, whose own server is `null` when the name does not say it. The head
 * is read with one letter added, so `mcp__memory__` counts as a tool of
 * `memory` and `mcp__mem` as the start of a server's name.
 */
export function pinnedServer(
  matcher: string,
  { names, servers }: Spelling,
): { readonly server: string | null } | null {
  const token = `${literalHead(matcher)}x`;
  const ref = names.read({ token, servers, place: "model" });
  return ref.kind === "mcp" && ref.tool !== null ? ref : null;
}

/** A literal the dialect reads as one tool, or cannot tell. */
export function mayNameOneTool(
  token: string,
  { names, servers }: Spelling,
): boolean {
  const ref = names.read({ token, servers, place: "model" });
  return ref.kind === "unknown" || (ref.kind === "mcp" && ref.tool !== null);
}

// ─── the probes ───────────────────────────────────────────────────────────────

/**
 * Server segments an MCP tool name really carries. `Google_Calendar` is
 * Anthropic's own connector naming (an underscore INSIDE the server segment);
 * the uuid is the SAME server as it appears in another session (hyphens). A
 * matcher meant to catch "MCP tools" has to reach both.
 */
const PROBE_SERVERS = [
  "srv",
  "Google_Calendar",
  "4f54037d-0499-426a-8573-6130f3da1ef8",
] as const;

/** Tool segments: plain, underscored, and the second underscored form. */
const PROBE_TOOLS = ["tool", "list_events", "update_event"] as const;

/** The simplest possible MCP tool — "does this pattern match MCP at all". */
export const simpleProbe = (spelling: Spelling): string =>
  nameIn(spelling, "srv", "tool");

/**
 * The two REAL-SHAPE probes a generic MCP matcher must also reach. Both are
 * measured: `mcp__[^_]+__[^_]+` does not fire on the first, `mcp__\w+__\w+`
 * does not fire on the second.
 */
export const realShapeProbes = (spelling: Spelling): readonly string[] => [
  nameIn(spelling, "Google_Calendar", "list_events"),
  nameIn(spelling, "4f54037d-0499-426a-8573-6130f3da1ef8", "update_event"),
];

/** Cap on segments harvested from a matcher — bounds the probe corpus. */
const MAX_DERIVED_SEGMENTS = 4;

/** Literal name-shaped runs inside one segment of a matcher (`mem.*` → `mem`). */
function literalRuns(segment: string): readonly string[] {
  return (segment.match(/[A-Za-z0-9][A-Za-z0-9_-]*/g) ?? []).slice(
    0,
    MAX_DERIVED_SEGMENTS,
  );
}

/**
 * Synthetic MCP tool names to test a matcher against: the generic corpus (the
 * real-world server/tool shapes) PLUS names built from the matcher's OWN literal
 * segments, so a legitimately scoped `mcp__memory__search.*` has something to
 * match. Derivation is POSITIONAL — segments are read from
 * the positions they occupy, never re-used as a different segment — so a malformed
 * `mcp_memory_search` cannot manufacture a probe that rescues it.
 */
export function mcpProbes(
  matcher: string,
  spelling: Spelling,
): readonly string[] {
  const { prefix, separator } = spelling;
  const text = withoutAnchors(matcher);
  const [server = "", ...tool] = text.startsWith(prefix)
    ? text.slice(prefix.length).split(separator)
    : [];
  const tools = [...literalRuns(tool.join(separator)), ...PROBE_TOOLS];
  return [...literalRuns(server), ...PROBE_SERVERS].flatMap((s) =>
    tools.map((t) => nameIn(spelling, s, t)),
  );
}

/**
 * Recover the server segment from a malformed MCP token so the corrected
 * `mcp__<server>__.*` form can be suggested. Returns null when nothing
 * name-shaped can be recovered (then the message spells the form out instead).
 *
 * After the whole prefix, the segment the user actually wrote is kept
 * (`mcp__memory_search` → `memory_search`, since a real server IS named like
 * `Google_Calendar`); after a mistyped one, only up to the next single `_` or
 * `-` (`mcp_memory_search`, `mcp-memory-search`, `mcp_memory_*` → `memory`).
 */
export function recoverMcpServer(
  token: string,
  affixes: McpAffixes,
): string | null {
  const text = withoutAnchors(token);
  const { prefix, separator } = affixes;
  const candidate = startsWithAnyCase(text, prefix)
    ? text.slice(prefix.length).split(separator)[0]
    : firstSeparatedSegment(text);
  // A recovered segment must be name-shaped, or the "suggestion" would be a
  // regex fragment — the bug that made the old advice grow `__.*` forever.
  return /^[A-Za-z][A-Za-z0-9_-]*$/.test(candidate) ? candidate : null;
}

/** What follows the prefix's word, up to the next single `_` or `-`. */
const firstSeparatedSegment = (text: string): string =>
  text.replace(/^[A-Za-z0-9]+[^A-Za-z0-9]/, "").split(/(?<!_)_(?!_)|-/)[0];
