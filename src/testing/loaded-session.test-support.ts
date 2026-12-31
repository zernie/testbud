/**
 * How a harness's own test support answers "what did the real agent load?":
 * the shape `../loading-oracle.real-agent.test.ts` asks through. Each adapter keeps
 * its answer beside itself, because reading it is that binary's own format.
 */
import type { SurfaceKind } from "../core/layout.js";

/** One start of the real agent. */
export interface AgentSession {
  /** The folder it runs in, a real path. */
  readonly cwd: string;
  /** A throwaway home. */
  readonly home: string;
  /** Installed as a plugin from this folder. */
  readonly plugin?: string;
}

/** The names the agent gives what it loaded, or why its answer has none. */
export type Loaded =
  | { readonly kind: "lists"; readonly names: readonly string[] }
  | { readonly kind: "does-not-say"; readonly why: string };

/** The starts the oracle asks about. */
export type SessionName = "root" | "nested" | "loose" | "installed";

/**
 * A place where testbud and the agent differ on purpose. It is part of the
 * expectation, so one that stops being true fails as an unknown one does.
 */
export interface KnownLimit {
  readonly in: SessionName;
  readonly surface: SurfaceKind;
  /** Which files, as a glob from the repository's root. */
  readonly files: string;
  readonly is: "loaded, not read" | "read, not loaded";
  readonly why: string;
}

/** One harness's real agent, as the oracle asks it. */
export interface LoadingProbe {
  readonly ask: (
    session: AgentSession,
  ) => Readonly<Record<SurfaceKind, Loaded>>;
  readonly limits: readonly KnownLimit[];
}

/** An agent names a plugin's entry `plugin:folder:name`; the last part is the file's own. */
export const lists = (names: readonly string[]): Loaded => ({
  kind: "lists",
  names: names.map((name) => name.split(":").at(-1) ?? name),
});

/** The names of the skills the agent offers the model in a repository of `files`. */
export type SkillOffer = (
  repo: AgentSession & { readonly files: Readonly<Record<string, string>> },
) => Promise<readonly string[]>;
