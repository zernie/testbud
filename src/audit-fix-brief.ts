/**
 * The words "Fix first" uses on the first screen of `audit`: who a fix is
 * about (a count and a kind: agents, skills) and why it matters, in a plain
 * sentence. Each sentence is built from the finding's structured fields (the
 * trifecta fix kind and its tools, a vocabulary note's tool and replacement),
 * never cut out of the full message, which `--verbose` and the report keep.
 *
 * Pure: data in, text out.
 */
import type {
  TrifectaFix,
  TrifectaFixOf,
  TrifectaLegs,
} from "./core/trifecta-fix.js";
import type { VocabularyNoteTerm } from "./scan.js";

/** A fix as the first screen says it: the problem, the edit if any, the units it lists. */
export interface Brief {
  readonly problem: string;
  readonly edit: string | null;
  readonly names: readonly string[];
}

/** The kind of unit a finding is about. */
export type UnitKind = "subagent" | "skill";

/** `9 agents`, `1 skill`, `3 skills and agents`: a count and its kind. */
export function unitCount(kinds: readonly UnitKind[]): string {
  const n = kinds.length;
  const agents = kinds.filter((k) => k === "subagent").length;
  const noun = unitNoun(n, agents);
  return `${String(n)} ${noun}`;
}

/** `agent` / `agents`: a noun agreeing with `n`. */
const agreeing = (n: number, noun: string): string =>
  n === 1 ? noun : `${noun}s`;

/** The noun for `n` units of which `agents` are agents. */
export function unitNoun(n: number, agents: number): string {
  if (agents === n) return agreeing(n, "agent");
  if (agents === 0) return agreeing(n, "skill");
  return "skills and agents";
}

/** The grammar of one sentence (singular or plural) and the tools behind it. */
interface Voice {
  readonly who: string;
  readonly one: boolean;
  readonly legs: TrifectaLegs;
}

/** `it` or `they`, and the verb that agrees with the subject. */
const they = (v: Voice): string => (v.one ? "it" : "they");
const verb = (v: Voice, one: string, many: string): string =>
  v.one ? one : many;

/** A leg's named tools, without the inherits-all wildcard. */
const named = (tools: readonly string[]): readonly string[] =>
  tools.filter((t) => t !== "*");

/** The tools that take in outside content: named when the finding names them. */
function intake(legs: TrifectaLegs): string {
  const tools = named(legs.untrusted);
  return tools.length === 0
    ? "take in outside content"
    : `take in outside content (${tools.slice(0, 2).join(", ")})`;
}

/** Why three open legs matter, said once for every kind that holds them. */
const leak = (v: Voice): string =>
  `${v.who} can leak secrets: \`tools:\` let ${v.one ? "it" : "them"} read private data, ${intake(v.legs)} and send data out`;

/** `` `a`, `b` ``. */
const ticked = (names: readonly string[]): string =>
  `\`${names.join("`, `")}\``;

/** What one trifecta fix kind says, from its fields and the voice. */
type Say<K extends TrifectaFix["kind"]> = (
  fix: TrifectaFixOf<K>,
  v: Voice,
) => string;

/**
 * Each fix kind's problem in plain words. A kind without an entry fails `tsc`,
 * so a new fix kind cannot reach the first screen without a sentence of its own.
 * It says no edit: the finding's own is the only one there is
 * (`./core/trifecta-fix.ts`).
 */
const SAY: { readonly [K in TrifectaFix["kind"]]: Say<K> } = {
  "declare-tools": (_fix, v) =>
    `${v.who} ${verb(v, "inherits", "inherit")} every tool because ${they(v)} ${verb(v, "has", "have")} no \`tools:\` line`,
  "remove-shell": (_fix, v) => leak(v),
  "narrowed-still-counts": (_fix, v) => leak(v),
  "remove-a-tool": (_fix, v) => leak(v),
  "fix-yaml": (_fix, v) =>
    `${v.who} ${verb(v, "has", "have")} frontmatter that is not valid YAML, so every tool is open`,
  "drop-pre-approval": (fix, v) =>
    `${v.who} ${verb(v, "pre-approves", "pre-approve")} ${ticked(fix.tools)} in \`allowed-tools:\`, so it runs without asking you`,
  "add-fence": (_fix, v) =>
    `${v.who} ${verb(v, "inherits", "inherit")} every tool because ${they(v)} ${verb(v, "has", "have")} no \`disallowed-tools:\` line`,
  "extend-fence": (_fix, v) =>
    `${v.who} ${verb(v, "has", "have")} a \`disallowed-tools:\` line that blocks none of the three`,
  "fork-agent-holds": (fix, v) =>
    `${v.who} ${verb(v, "runs", "run")} as agent \`${fix.agent}\`, whose \`tools:\` can read private data, ${intake(v.legs)} and send data out`,
  "fork-agent-open": (fix, v) =>
    `${v.who} ${verb(v, "runs", "run")} as agent \`${fix.agent}\`, which may hold every tool`,
};

/** Calls the entry for this fix's own kind. */
function sayFix<K extends TrifectaFix["kind"]>(
  fix: TrifectaFixOf<K>,
  v: Voice,
): string {
  return SAY[fix.kind](fix, v);
}

/** One group of trifecta findings with one fix: the units, their kinds, the fix. */
export interface TrifectaGroup {
  readonly names: readonly string[];
  readonly kinds: readonly UnitKind[];
  readonly fix: TrifectaFix;
  /** The tools that supplied each leg, shared by every unit in the group. */
  readonly legs: TrifectaLegs;
  /** The finding's own edit, or null when it has none. */
  readonly edit: string | null;
}

/**
 * The units' names without their scope (`crypto:analyzer` → `analyzer`), but
 * only when every bare name stays unique in the list: a scope that tells two
 * units apart is kept. The scope is the `:`-joined directory path the scan
 * builds an agent's name from (`agentSurfaceName`), so the last segment is
 * the file's own name.
 */
export function bareNames(names: readonly string[]): readonly string[] {
  const bare = names.map((n) => n.split(":").at(-1) ?? n);
  return new Set(bare).size === bare.length ? bare : names;
}

/** A trifecta group as the first screen says it. */
export function trifectaBrief(g: TrifectaGroup): Brief {
  const v: Voice = {
    who: unitCount(g.kinds),
    one: g.kinds.length === 1,
    legs: g.legs,
  };
  return {
    problem: sayFix(g.fix, v),
    edit: g.edit,
    names: bareNames(g.names),
  };
}

/** Agents that list one tool name the platform no longer provides, or testbud does not know. */
export interface TermGroup {
  readonly term: VocabularyNoteTerm;
  /** Every agent that lists it. */
  readonly units: readonly string[];
}

/** Why a tool name does not reach the agent, and the edit. */
type Says = Pick<Brief, "edit"> & { readonly why: string };

/** A retired name, and its replacement when the vocabulary names one. */
const retiredSays = (replacedBy: string | undefined): Says => ({
  why: "a tool that no longer exists",
  edit: replacedBy === undefined ? "remove it" : `use "${replacedBy}"`,
});

/** What a tool-name note says after its subject, by verdict. */
function termSays(term: VocabularyNoteTerm): Says {
  switch (term.verdict) {
    case "retired":
      return retiredSays(term.replacedBy);
    case "unrecognised":
      return { why: "a tool testbud does not know", edit: null };
  }
}

/** A tool-name note as the first screen says it: one agent by name, several counted and listed. */
export function termBrief(g: TermGroup): Brief {
  const units = bareNames(g.units);
  const one = units.length === 1;
  const who = one
    ? `subagent ${units[0] ?? ""}`
    : `${String(units.length)} subagents`;
  const { why, edit } = termSays(g.term);
  return {
    problem: `${who} ${one ? "asks" : "ask"} for "${g.term.tool}", ${why}`,
    edit,
    names: one ? [] : units,
  };
}
