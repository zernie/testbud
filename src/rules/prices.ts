/**
 * THE PRICES — what each class of finding costs the grade, in one table. A rule
 * module puts a key of it on a finding (`Finding.price`); several rules may
 * share one (a skill the model is never offered, for a missing `---` line or
 * for a missing description), and `CLASS_MAX` (`../core/price.ts`) caps what one
 * class may cost in all. A price absent here does not compile (`./index.ts`).
 *
 * `evidence` is required and says how we know the finding is true. Each `fact`
 * here is run again, on the mistake and on the same repository without it, by
 * `../planted-problems.real-agent.test.ts`, which does not compile until a new price
 * has its proof for every agent. A finding nobody can prove gets no price: its
 * rule weighs it `UNSURE`.
 *
 * The KEY ORDER breaks ties between rows of equal cost, in every report.
 */
import type { Price, PriceEvidence } from "../core/price.js";

/** The mistake's cost by what it does: nothing runs, a unit is lost, a reference is dead, a footgun. */
const NEVER_RUNS = 15;
const LOST_UNIT = 10;
const DEAD_REFERENCE = 8;
const FOOTGUN = 5;

/** What the agent's own program did with the mistake. */
const fact = (because: string) =>
  ({ known: "fact", because }) as const satisfies PriceEvidence;

export const PRICES = {
  import: {
    ring: "Truthfulness",
    points: DEAD_REFERENCE,
    caps: false,
    repeats: "each",
    label:
      "instruction import(s) naming a file that is not there (missing, or wrong letter case)",
    row: {
      one: "import names a missing file",
      many: "imports name a missing file",
    },
    resolves: "imports",
    evidence: fact(
      "no text of the file reaches the model when the import names a missing file or a folder; with the name right it does",
    ),
  },
  "missing-hook": {
    ring: "Truthfulness",
    points: NEVER_RUNS,
    caps: true,
    repeats: "each",
    label: "hook script(s) missing (never run)",
    row: { one: "hook script is missing", many: "hook scripts are missing" },
    resolves: "hooks",
    evidence: fact("the script never runs, and the session says nothing of it"),
  },
  "hook-event": {
    ring: "Structure",
    points: NEVER_RUNS,
    caps: true,
    repeats: "each",
    label: "hook(s) on an unknown event (never fire)",
    row: {
      one: "hook has an unknown event",
      many: "hooks have an unknown event",
    },
    resolves: "hooks",
    evidence: fact("a hook on an event the agent does not have never fires"),
  },
  "skill-left-out": {
    ring: "Triggering",
    points: LOST_UNIT,
    caps: true,
    repeats: "each",
    label: "skill(s) the model is never offered (no header or description)",
    row: {
      one: "skill is hidden from the model",
      many: "skills are hidden from the model",
    },
    resolves: null,
    evidence: {
      known: "fact",
      because:
        "each harness's own program was run on a skill with each gap, and only a gap it leaves out of the model's list is charged (src/core/skill-load.ts)",
    },
  },
  "dead-tool": {
    ring: "Structure",
    points: DEAD_REFERENCE,
    caps: true,
    // A wrong name copied into 80 agents is one mistake, fixed once (#1100).
    repeats: "per-mistake",
    label: "unavailable agent tool name(s) (typo / never-available)",
    row: {
      one: "agent tool does not exist",
      many: "agent tools do not exist",
    },
    resolves: "tools",
    evidence: fact("a subagent that lists the name is not given such a tool"),
  },
  "disallowed-typo": {
    ring: "Structure",
    points: FOOTGUN,
    caps: false,
    repeats: "each",
    label: "disallowedTools typo(s) that block nothing",
    row: {
      one: "blocked tool is misspelled",
      many: "blocked tools are misspelled",
    },
    resolves: "tools",
    evidence: fact("the subagent keeps the tool it meant to give up"),
  },
  "allowed-tools-typo": {
    ring: "Structure",
    points: FOOTGUN,
    caps: false,
    repeats: "each",
    label: "skill allowed-tools typo(s), approving nothing",
    row: {
      one: "allowed tool is misspelled",
      many: "allowed tools are misspelled",
    },
    resolves: "tools",
    evidence: fact("the tool the skill meant to approve is still refused"),
  },
  frontmatter: {
    ring: "Structure",
    points: LOST_UNIT,
    caps: true,
    repeats: "each",
    label: "surface(s) missing required frontmatter",
    row: {
      one: "required field is missing",
      many: "required fields are missing",
    },
    resolves: null,
    evidence: fact(
      "a project's subagent without a name or a description is not among the session's agents",
    ),
  },
  "frontmatter-value": {
    ring: "Structure",
    points: FOOTGUN,
    // Only that agent fails, and only where the provider has no such model.
    caps: false,
    repeats: "each",
    label: "agent(s) with a mistyped model, which fail when they are started",
    row: {
      one: "agent has a mistyped model",
      many: "agents have a mistyped model",
    },
    resolves: null,
    evidence: fact(
      "the name is sent to the provider as written, and the subagent fails when the provider has no such model",
    ),
  },
  "mcp-server": {
    ring: "Structure",
    points: DEAD_REFERENCE,
    caps: true,
    repeats: "each",
    label:
      "MCP config problem(s): a server with no command/url, or a file that does not parse",
    row: { one: "MCP config problem", many: "MCP config problems" },
    resolves: "MCP",
    evidence: fact(
      "no server of a file that does not parse is started, nor an entry with no command or url",
    ),
  },
  "mcp-hook": {
    ring: "Structure",
    points: DEAD_REFERENCE,
    caps: true,
    repeats: "each",
    label:
      "mcp_tool hook(s) incomplete, or calling a server by a name it does not run under",
    row: { one: "MCP hook never runs", many: "MCP hooks never run" },
    resolves: "MCP",
    evidence: fact(
      "no server is called for a hook that names no tool, or a declared server by another name",
    ),
  },
  fence: {
    ring: "Structure",
    points: LOST_UNIT,
    // The model is still offered these; one it is not costs "skill-left-out".
    caps: false,
    repeats: "each",
    label: "skill header(s) ignored: no opening `---` line",
    row: { one: "skill header is ignored", many: "skill headers are ignored" },
    resolves: null,
    evidence: fact(
      "the header's fields do not apply, and its lines are read as the skill's text",
    ),
  },
  "plugin-layout": {
    ring: "Structure",
    points: LOST_UNIT,
    caps: true,
    repeats: "each",
    label:
      "folder(s) inside the plugin's manifest folder, which the harness never loads",
    row: {
      one: "folder is in the wrong place",
      many: "folders are in the wrong place",
    },
    resolves: null,
    evidence: fact(
      "nothing in the folder is loaded; at the plugin's root the same files are",
    ),
  },
  "hook-block": {
    ring: "Structure",
    points: NEVER_RUNS,
    caps: true,
    repeats: "each",
    label: "hook(s) seeming to block but silently letting the call through",
    row: {
      one: "hook does not really block",
      many: "hooks do not really block",
    },
    resolves: null,
    evidence: fact("the call the hook means to stop goes through"),
  },
  "dead-matcher": {
    ring: "Structure",
    points: NEVER_RUNS,
    caps: true,
    repeats: "each",
    label: "hook matcher(s) not firing as written",
    row: { one: "hook never fires", many: "hooks never fire" },
    resolves: "hooks",
    evidence: fact("the hook does not fire for the tool it names"),
  },
} as const satisfies Readonly<Record<string, Price>>;

/** A price's name: what a rule may declare and put on a finding. */
export type PriceId = keyof typeof PRICES;
