/**
 * One container ATTEMPT of `env: { kind: "docker" }` (testbud#599):
 * its mounts, how a command the eval writes calls back into testbud inside the
 * image, the runner that is one `ContainerHost.run`, and what the attempt adds
 * to the cache key, the lock and the report. Deciding a run can be a container
 * run, and the checks before trial 1, are in `./eval-container.ts`.
 *
 * Pure, or takes its effects as arguments: the port is the only effect, and
 * `./eval-probe-place.ts` hands it in.
 */
import { type ContainerAttempt, type Mount } from "./core/container.js";
import type { AgentRunArgs, AgentRunner, RunOut } from "./core/eval-driver.js";
import { oneLine, type TrialExecution } from "./eval-container.js";
import type { StubLauncher } from "./tool-stub.js";

/** The auto-wired PreToolUse intercept hook's command, for a launcher. */
export function interceptCommand(launcher: StubLauncher): string {
  return `"${launcher.node}" "${launcher.cli}" hook-runtime intercept-tool`;
}

/** What a container runner needs from its caller: the argv and the env of a run. */
export interface ContainerRunnerParts {
  readonly argv: (a: AgentRunArgs) => readonly string[];
  /** The complete env of the attempt (effort pinned, session identity gone). */
  readonly env: (a: AgentRunArgs) => Readonly<Record<string, string>>;
}

/**
 * The runner of one container attempt: one `ContainerHost.run` per call, which
 * resolves after the container is stopped. An attempt whose container could
 * not be confirmed stopped THROWS — it is never scored, cached or locked, the
 * same choice as the start guard. A hook its image could not run is the loss
 * rule's to find (`classifyRun`), as on every other placement.
 */
export function containerRunner(
  ex: Extract<TrialExecution, { readonly kind: "container" }>,
  mounts: readonly Mount[],
  parts: ContainerRunnerParts,
): AgentRunner {
  return (a) =>
    ex.plan.port
      .run({
        run: { ...a, env: { ...parts.env(a) }, replaceEnv: true },
        argv: parts.argv(a),
        mounts,
        recipe: ex.recipe,
        options: ex.plan.options,
      })
      .then(scoredOut);
}

function scoredOut(attempt: Readonly<ContainerAttempt>): Readonly<RunOut> {
  switch (attempt.kind) {
    case "stop-failed":
      throw new Error(
        `container attempt could not be confirmed stopped (${oneLine(attempt.detail)}): a process ` +
          "it started may still be writing, so the attempt is not scored, cached or locked.",
      );
    case "ran":
      return attempt.out;
  }
}
