/**
 * `hook-matcher` — a hook `matcher` that does not fire as written: a tool-name
 * typo, a pattern that does not compile, an MCP pattern that reaches no tool, or
 * a declared server by a name its tools do not carry. A pattern that misses some
 * servers or every name we tried, and a server declared nowhere, are said and cost nothing: it may be
 * on purpose, and the user may have the server. See docs/rules/hook-matcher.md.
 */
import {
  UNSURE,
  type Unpriced,
  type WeightByKind,
} from "../core/weight-by-kind.js";
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";

type Matcher = ScanInput["hookMatcherFindings"][number];
type Brief = NonNullable<Finding["brief"]>;

/** `use "X"` when the finding names a fix. */
const useSuggested = (f: Matcher): string | null =>
  f.suggestion === undefined ? null : `use "${f.suggestion}"`;

/** `A hook never fires: matcher "X" <why>`. */
const dead = (f: Matcher, why: string): string =>
  `A hook never fires: matcher "${f.matcher}" ${why}`;

/** Each kind in a few words; null where only the message names the cure. */
const SAYS: {
  readonly [K in Matcher["kind"]]: (f: Matcher) => Brief | null;
} = {
  "tool-typo": (f) => ({
    problem: dead(f, "matches no tool"),
    edit: useSuggested(f),
  }),
  "invalid-regex": (f) => ({
    problem: dead(f, "is not a valid pattern"),
    edit: null,
  }),
  "permission-syntax": (f) => ({
    problem: `A hook matcher is a permission rule: "${f.matcher}" selects no such call`,
    edit: useSuggested(f),
  }),
  "no-tool-name": (f) => ({
    problem: `A hook matcher, or a part of it, can match no tool: "${f.matcher}"`,
    edit: useSuggested(f),
  }),
  // With no server to suggest, its message spells the agent's own form out.
  "mcp-form": (f) =>
    f.suggestion === undefined
      ? null
      : { problem: dead(f, "matches no MCP tool"), edit: useSuggested(f) },
  "mcp-unlikely": (f) =>
    f.suggestion === undefined
      ? null
      : {
          problem: `A hook may never fire: matcher "${f.matcher}" does not look like an MCP tool name`,
          edit: useSuggested(f),
        },
  "mcp-narrow": (f) => ({
    problem: `A hook may skip some MCP tools: matcher "${f.matcher}" is too narrow`,
    edit: useSuggested(f),
  }),
  "mcp-misses-declared": (f) => ({
    problem: `A hook skips an MCP server declared here: matcher "${f.matcher}" does not match its name`,
    edit: useSuggested(f),
  }),
  "mcp-other-name": (f) => ({
    problem: `A hook matcher names a declared MCP server by another name than its tools have: "${f.matcher}"`,
    edit: useSuggested(f),
  }),
  "mcp-undeclared": (f) => ({
    problem: `A hook fires only for people who have an MCP server not declared here: matcher "${f.matcher}"`,
    edit: null,
  }),
  // Its message names the event the hook belongs on: nothing shorter says that.
  "not-a-source": () => null,
};

/** Kinds found by trying names on the matcher, not by reading what it says. */
type Guessed = Extract<
  Matcher["kind"],
  "mcp-unlikely" | "mcp-narrow" | "mcp-misses-declared" | "mcp-undeclared"
>;

const DEAD = { price: "dead-matcher" } as const;

/**
 * What each kind weighs. Which servers a user has, and which of them a pattern
 * was meant for, cannot be seen from here, so what is said of either is a guess.
 * A guess has no price (`Guessed`): giving it one does not compile.
 */
const WEIGHTS = {
  "tool-typo": DEAD,
  "invalid-regex": DEAD,
  "permission-syntax": DEAD,
  "no-tool-name": DEAD,
  "mcp-form": DEAD,
  "mcp-unlikely": UNSURE,
  "mcp-narrow": UNSURE,
  "mcp-misses-declared": UNSURE,
  "mcp-other-name": DEAD,
  "mcp-undeclared": UNSURE,
  "not-a-source": DEAD,
} as const satisfies WeightByKind<Matcher["kind"], "dead-matcher"> &
  Readonly<Record<Guessed, Unpriced>>;

const findings = (scan: ScanInput): readonly Finding<Matcher["kind"]>[] =>
  scan.hookMatcherFindings.map((f) => {
    const brief = SAYS[f.kind](f);
    return {
      kind: "finding",
      path: f.at.path,
      ...(f.at.line.kind === "line" ? { line: f.at.line.line } : {}),
      subject: f.event,
      message: f.message,
      weighedAs: f.kind,
      ...(brief === null ? {} : { brief }),
      harnesses: f.harnesses,
    };
  });

export const hookMatcher = defineRule({
  id: "hook-matcher",
  runs: "per-plugin",
  needs: "shellHooks",
  group: "nudge",
  bucket: "structural-closed",
  surface: ["hook"],
  defaultSeverity: "warn",
  cure: "edit",
  summary:
    "A hook matcher fires as written (no tool-name typo, no MCP pattern that reaches nothing or misses real server names).",
  detector: "hookMatcherIssues",
  upstreamPrevention: "compiled hook tool()/tools() matcher is typed",
  weights: WEIGHTS,
  findings,
});
