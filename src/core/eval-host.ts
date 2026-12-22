/**
 * Every machine port an eval reads, as one type (testbud#416): the repository
 * copy (`experimental_workspace`), and what places a run in a container or
 * the sandbox. A root wires one value
 * (`src/host/workspace-host.io.ts`).
 */
import type { Confiner } from "./confine.js";
import type { ContainerHost } from "./container.js";
import type { RouteFacts } from "./sandbox-route.js";
import type { WorkspaceHost } from "./workspace.js";

/** The sandbox this machine offers a local eval run (the port). */
export interface EvalSandboxHost {
  /** The machine's facts for the route; probes the sandbox once per process. */
  readonly facts: () => RouteFacts;
  readonly confiner: () => Confiner;
  /** This process's own `node`, which the sandbox can read: the check before trial 1 runs it. */
  readonly nodeBinary: string;
}

export type EvalHost = WorkspaceHost & {
  /** Runs an attempt in a container (`env: { kind: "docker" }`); absent on a host without that adapter. */
  readonly container?: ContainerHost;
  /** Confines a local run's attempts; absent on a host without that adapter. */
  readonly sandbox?: EvalSandboxHost;
};
