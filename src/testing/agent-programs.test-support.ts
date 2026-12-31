/**
 * The program of every agent testbud says something about, by the agent's name:
 * the registered adapters' own, and the ones of the prototypes. A new prototype
 * does not compile here until it has one.
 */
import { ADAPTERS } from "../adapter-registry.js";
import type { AGENT_PROTOTYPES } from "./agent-prototypes.test-support.js";

type Agent = (typeof ADAPTERS)[number] | (typeof AGENT_PROTOTYPES)[number];
type Driven = Extract<Agent, { readonly harnessTesting: true }>;

/** An agent's program: what a test names to start it. */
export interface AgentProgram {
  readonly agentBinary: string;
}

/** The programs of the agents testbud does not drive: their adapter names none. */
const UNDRIVEN: Readonly<
  Record<Exclude<Agent["name"], Driven["name"]>, AgentProgram>
> = {
  copilot: { agentBinary: "copilot" },
  cursor: { agentBinary: "cursor-agent" },
};

/** Every agent's program, by the agent's name. */
const PROGRAMS: ReadonlyMap<string, AgentProgram> = new Map([
  ...ADAPTERS.map(({ name, runtime }) => [name, runtime] as const),
  ...Object.entries(UNDRIVEN),
]);

/** The program of `agent`. */
export function programOf(agent: { readonly name: string }): AgentProgram {
  const program = PROGRAMS.get(agent.name);
  if (program === undefined)
    throw new Error(`agent-programs.test-support.ts names no ${agent.name}`);
  return program;
}

/** The name of every agent's program, as a shell finds it. */
export const agentPrograms = (): readonly string[] =>
  [...PROGRAMS.values()].map(({ agentBinary }) => agentBinary);
