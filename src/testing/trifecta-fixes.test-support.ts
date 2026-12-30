/**
 * One lethal-trifecta decision of every kind, for the tests of the words said
 * about them. Keyed by kind, and by the reason a fork is open, so a new kind or
 * reason joins every such test or does not compile.
 */
import { keys } from "remeda";

import type {
  ForkOpenReason,
  TrifectaFix,
  TrifectaFixOf,
  TrifectaLegs,
} from "../core/trifecta-fix.js";

type Several<T> = readonly [T, ...(readonly T[])];

const WHY_OPEN: Readonly<Record<ForkOpenReason, true>> = {
  missing: true,
  unloadable: true,
  ambiguous: true,
  spawns: true,
  "outside-project": true,
};

const forkOpen = (why: ForkOpenReason) =>
  ({ kind: "fork-agent-open", agent: "probe-fence", why }) as const;

const BY_KIND: {
  readonly [K in TrifectaFix["kind"]]: Several<TrifectaFixOf<K>>;
} = {
  "declare-tools": [{ kind: "declare-tools" }],
  "remove-shell": [{ kind: "remove-shell", shell: "Bash" }],
  "narrowed-still-counts": [
    {
      kind: "narrowed-still-counts",
      grants: ["Bash(node ./scripts/x.mjs:*)"],
      shell: "Bash",
    },
  ],
  "remove-a-tool": [{ kind: "remove-a-tool" }],
  "fix-yaml": [
    { kind: "fix-yaml", field: "tools" },
    { kind: "fix-yaml", field: "disallowed-tools" },
  ],
  "drop-pre-approval": [{ kind: "drop-pre-approval", tools: ["Bash"] }],
  "add-fence": [{ kind: "add-fence" }],
  "extend-fence": [
    {
      kind: "extend-fence",
      declared: ["WebFetch", "Bash(curl:*)"],
      ignored: ["Bash(curl:*)"],
    },
    { kind: "extend-fence", declared: ["Read"], ignored: [] },
    { kind: "extend-fence", declared: [], ignored: [] },
  ],
  "fork-agent-holds": [
    {
      kind: "fork-agent-holds",
      agent: "probe-fence",
      path: "agents/probe-fence.md",
    },
  ],
  "fork-agent-open": [
    forkOpen("missing"),
    ...keys(WHY_OPEN)
      .filter((why) => why !== "missing")
      .map(forkOpen),
  ],
};

/** Every kind, with every reason a fork can be open for. */
export const EVERY_TRIFECTA_FIX: readonly TrifectaFix[] =
  Object.values(BY_KIND).flat();

/** The same, each after a title for `it.each("%s …")`. */
export const TITLED_TRIFECTA_FIXES = EVERY_TRIFECTA_FIX.map(
  (fix) => [Object.values(fix).flat().join(" "), fix] as const,
);

/** Three full legs, with long MCP names: the realistic worst case. */
export const FULL_LEGS: TrifectaLegs = {
  private: ["Read", "Grep", "Glob", "Bash", "mcp__github__get_file_contents"],
  untrusted: ["WebFetch", "WebSearch", "mcp__github__issue_read"],
  exfil: ["Bash", "mcp__github__create_pull_request", "WebFetch"],
};

/** The tools of these legs that a text names, as whole words. */
export const legToolsIn = (
  text: string,
  legs: TrifectaLegs,
): readonly string[] =>
  [...new Set([...legs.private, ...legs.untrusted, ...legs.exfil])].filter(
    (tool) => text.match(/\w+/g)?.includes(tool) ?? false,
  );
