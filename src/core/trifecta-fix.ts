/**
 * What a lethal-trifecta finding says, as a TYPE, and the words rendered from it.
 *
 * The detector (`./lethal-trifecta.ts`) decides WHY a unit holds all three legs.
 * That decision is the behaviour, so it is data a test can assert (`fix.kind`),
 * not a sentence a test has to grep. {@link describeFix} turns it into words,
 * under the `tidy-output` rule: one line, with the reasons left to
 * docs/rules/lethal-trifecta.md. Pure.
 *
 * NO EDIT TAKES A TOOL AWAY. testbud reads the header, never what the unit's
 * steps run, so it cannot know which tool the unit can lose. Only the kinds of
 * {@link EditableKind} may carry an edit, and an edit on any other does not
 * compile ({@link Said}). The rest state the fact; how to close it, for an
 * author who wants to, is on the rule's page.
 *
 * The leg vocabulary lives here too; the detector re-exports it.
 */
import type { FixText } from "./finding-groups.js";

/** The three capability legs of the lethal trifecta. */
export type TrifectaLeg = "private" | "untrusted" | "exfil";

/** The tools classified into each leg (base names, de-duplicated). */
export interface TrifectaLegs {
  /** LEG A — tools that can read private data (secrets, files, repo). */
  readonly private: readonly string[];
  /** LEG B — tools that ingest untrusted / attacker-controllable content. */
  readonly untrusted: readonly string[];
  /** LEG C — tools that can exfiltrate data out of the trust boundary. */
  readonly exfil: readonly string[];
}

/**
 * - `declare-tools` — a subagent with no `tools:` line.
 * - `remove-shell` — an unrestricted shell grant supplies two legs on its own.
 * - `narrowed-still-counts` — a restricted shell grant that still counts: the
 *   author already narrowed, and that did not count.
 * - `remove-a-tool` — no shell leg: the named tools carry all three legs.
 * - `fix-yaml` — the block does not parse, so the field it holds is unread.
 * - `drop-pre-approval` — a skill's `allowed-tools:` pre-approves a leg tool.
 * - `add-fence` — a skill with no `disallowed-tools:` line.
 * - `extend-fence` — a skill whose `disallowed-tools:` closes no leg: empty,
 *   restricted entries (`ignored`), or a partial list.
 * - `fork-agent-holds` — a forked skill's agent (`path`) holds all three legs:
 *   that agent's `tools:` decide, not the skill's header.
 * - `fork-agent-open` — a forked skill names an agent the scan cannot read, so
 *   the fork may run with every tool (`why`).
 *
 * No payload lists tools to deny: a renderer can then never print such a list.
 */
export interface TrifectaFixFields {
  readonly "declare-tools": Record<never, never>;
  readonly "remove-shell": { readonly shell: string };
  readonly "narrowed-still-counts": {
    readonly grants: readonly string[];
    readonly shell: string;
  };
  readonly "remove-a-tool": Record<never, never>;
  readonly "fix-yaml": { readonly field: "tools" | "disallowed-tools" };
  readonly "drop-pre-approval": { readonly tools: readonly string[] };
  readonly "add-fence": Record<never, never>;
  readonly "extend-fence": {
    readonly declared: readonly string[];
    readonly ignored: readonly string[];
  };
  readonly "fork-agent-holds": {
    readonly agent: string;
    readonly path: string;
  };
  readonly "fork-agent-open": {
    readonly agent: string;
    readonly why: ForkOpenReason;
  };
}

/**
 * Why a skill's agent is not one the scan can read. Each means the fork may run
 * with every tool:
 * - `missing`: no agent file in the project's agent directory answers to the
 *   name (a built-in, a typo, an agent from elsewhere).
 * - `unloadable`: the one file that answers lacks a field the harness needs to
 *   load it as an agent, or its header is not the first thing in it.
 * - `ambiguous`: more than one file anywhere the harness looks answers to it, so
 *   which one runs depends on where the session starts.
 * - `spawns`: the agent can start another agent, which brings its own tools.
 * - `outside-project`: the skill is not in the project's skill directory, where
 *   the name is known to resolve.
 *
 * @beta
 */
export type ForkOpenReason =
  | "missing"
  | "unloadable"
  | "ambiguous"
  | "spawns"
  | "outside-project";

/** One kind of fix, with the fields that kind carries. */
export type TrifectaFixOf<K extends keyof TrifectaFixFields> = {
  readonly kind: K;
} & TrifectaFixFields[K];

export type TrifectaFix = {
  readonly [K in keyof TrifectaFixFields]: TrifectaFixOf<K>;
}[keyof TrifectaFixFields];

/** Backticked names: `` `a`, `b` ``. */
const ticked = (names: readonly string[]): string =>
  `\`${names.join("`, `")}\``;

/** A leg's first supplier, and how many more: one line holds three legs. */
const few = (tools: readonly string[]): string =>
  tools.length > 1
    ? `${tools[0] ?? ""} +${String(tools.length - 1)}`
    : tools.join(", ");

/** What an explicit all-three contract holds. */
const holds = (legs: TrifectaLegs): string =>
  `read (${few(legs.private)}), take in untrusted (${few(legs.untrusted)}), ` +
  `send out (${few(legs.exfil)})`;

/** Why an existing fence closes nothing. */
function fenceProblem(declared: readonly string[], ignored: readonly string[]) {
  if (declared.length === 0)
    return "`disallowed-tools:` is empty and denies nothing";
  if (ignored.length === 0)
    return `\`disallowed-tools: ${declared.join(", ")}\` blocks none of the three`;
  const rest =
    ignored.length === declared.length
      ? ""
      : ", and the rest blocks none of the three";
  return `\`disallowed-tools:\` names ${ticked(ignored)}, and an entry with a restriction is ignored${rest}`;
}

/**
 * The kinds whose edit cannot take away a tool the author did not already give
 * up in the unit's own file: repairing a header, and only that.
 */
type EditableKind = "fix-yaml" | "fork-agent-open";

/** A finding that states a fact and names no edit. */
export interface Fact {
  /** What is wrong, naming the field that decides it. */
  readonly problem: string;
  readonly edit: null;
}

/** What a finding of kind `K` may say: an edit only where it is safe. */
export type Said<K extends keyof TrifectaFixFields> = K extends EditableKind
  ? FixText
  : Fact;

const fact = (problem: string): Fact => ({ problem, edit: null });

/**
 * Why a forked skill's agent does not bound it. Only a file that may not load
 * has an edit: its header is broken, and the other reasons are choices.
 */
const FORK_OPEN: {
  readonly [R in ForkOpenReason]: (
    agent: string,
  ) => R extends "unloadable" ? FixText : Fact;
} = {
  missing: (agent) =>
    fact(
      `runs as agent \`${agent}\`, no agent file in this project, so no \`tools:\` line is known to limit it`,
    ),
  unloadable: (agent) => ({
    problem: `runs as agent \`${agent}\`, whose file may not load, so its \`tools:\` may not apply`,
    edit: "give it a `description:` and put its header first; its `tools:` then apply",
  }),
  ambiguous: (agent) =>
    fact(
      `runs as agent \`${agent}\`; more than one file has that name, so whose \`tools:\` apply depends on where the session starts`,
    ),
  spawns: (agent) =>
    fact(
      `runs as agent \`${agent}\`, whose \`tools:\` let it start other agents with tools of their own`,
    ),
  "outside-project": (agent) =>
    fact(
      `runs as agent \`${agent}\`, known to resolve only from a project skill, so its \`tools:\` may not apply`,
    ),
};

/** The edit for a header that does not parse, and what it changes. */
const FIX_YAML = "fix the YAML; the tool lines you declared then apply";

/**
 * Each kind's words, keyed by kind: a kind without an entry, an entry that
 * reads a field its kind does not carry, or an edit where none is allowed,
 * fails `tsc`.
 */
const DESCRIBE: {
  readonly [K in keyof TrifectaFixFields]: (
    fix: TrifectaFixOf<K>,
    legs: TrifectaLegs,
  ) => Said<K>;
} = {
  "declare-tools": () =>
    fact("no `tools:` line, so every session tool is inherited"),
  "remove-shell": (fix, legs) =>
    fact(
      `\`tools:\` let it ${holds(legs)}; ${fix.shell} alone reads and sends out`,
    ),
  "narrowed-still-counts": (fix, legs) =>
    fact(
      `\`tools:\` let it ${holds(legs)}; ${ticked(fix.grants)} counts as all of ${fix.shell}`,
    ),
  "remove-a-tool": (_fix, legs) => fact(`\`tools:\` let it ${holds(legs)}`),
  "fix-yaml": (fix) => ({
    problem:
      fix.field === "tools"
        ? "frontmatter is not valid YAML, so `tools:` is unread and every tool is inherited"
        : "frontmatter is not valid YAML, so no `disallowed-tools:` fence is read",
    edit: FIX_YAML,
  }),
  "drop-pre-approval": (fix) =>
    fact(
      `\`allowed-tools:\` pre-approves ${ticked(fix.tools)}, one of the three`,
    ),
  "add-fence": () =>
    fact("no `disallowed-tools:` line, so every session tool is inherited"),
  "extend-fence": (fix) => fact(fenceProblem(fix.declared, fix.ignored)),
  "fork-agent-holds": (fix, legs) =>
    fact(`\`tools:\` in ${fix.path} let it ${holds(legs)}`),
  "fork-agent-open": (fix) => FORK_OPEN[fix.why](fix.agent),
};

/** The problem and the edit, from the detector's decision and this unit's legs. */
export function describeFix<K extends keyof TrifectaFixFields>(
  fix: TrifectaFixOf<K>,
  legs: TrifectaLegs,
): Said<K> {
  return DESCRIBE[fix.kind](fix, legs);
}

/**
 * The units whose legs all come from the session (`cause: "session"`), as one
 * finding for the whole repository instead of one per unit (#539), from how
 * many they are. The risk is the session's: in auto mode, Claude Code's default
 * for interactive sessions, a classifier rather than the person approves each
 * call. Pure.
 */
export function sharedBySession(units: number): Fact {
  const who =
    units === 1 ? "skill or subagent has" : "skills or subagents have";
  const inherits = units === 1 ? "it inherits" : "they inherit";
  return fact(
    `${String(units)} ${who} no \`disallowed-tools:\` or \`tools:\` line, ` +
      `so ${inherits} every session tool and can read private data, take in ` +
      "outside content and send data out; in auto mode a classifier, not you, " +
      "approves each call",
  );
}
