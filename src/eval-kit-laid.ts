/**
 * A look at a setup laid as a run's own is (`./eval-kit-lay.ts`), in a
 * directory that is gone when the look is over: what a run will load is read
 * from such a copy, never from the dirs the author named.
 */
import type { KitRunMachine } from "./core/eval-kit/machine.js";
import type { SkillsSetup } from "./core/eval-kit/samples.js";
import { laySetup, type LaidSetup } from "./eval-kit-lay.js";
import { copyWorkspace, type WorkspacePort } from "./eval-kit-workspace.js";

/** What a setup is laid with: the port its copies are made by, and the harness's skills folders. */
export interface LaidWith {
  readonly port: WorkspacePort & { readonly machine: KitRunMachine };
  /** Every folder the harness reads a project's skills from. */
  readonly skillsHomes: readonly string[];
}

/** `read` over `setup` laid in a dir of its own, which is gone when it returns or throws. */
export function withLaid<T>(
  setup: SkillsSetup,
  { port, skillsHomes }: LaidWith,
  read: (laid: LaidSetup<void>) => T,
): T {
  const { machine } = port;
  const base = machine.tree();
  const workspace = (cwd: string): void => {
    copyWorkspace(port, setup, cwd);
  };
  try {
    return read(laySetup(machine, setup, { base, workspace, skillsHomes }));
  } finally {
    machine.remove([base]);
  }
}
