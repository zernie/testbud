/**
 * One command of a real agent, run to its end.
 *
 * An agent can finish its work and then never exit: on macOS Claude Code
 * 2.1.187 prints its success line and hangs inside its own exit handlers
 * (testbud#1701). So the caller says which output means "the work is done", and
 * a process still there a moment later is stopped. A command that never says so
 * fails, before the test's own limit, with all a reader needs to run it again.
 */
import { spawn } from "node:child_process";

/** One command. */
export interface Command {
  readonly binary: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Does this output say the work is done? Without it, only the exit does. */
  readonly saysDone?: (stdout: string) => boolean;
  /** Milliseconds; under vitest's `testTimeout`, or the test dies first, silent. */
  readonly limit?: number;
  /** Milliseconds a process gets to exit after it said it is done. */
  readonly grace?: number;
}

/** What a command printed. */
export interface Printed {
  readonly stdout: string;
  readonly stderr: string;
}

/** Why a command failed, with what it takes to run it again. */
const failure = (command: Command, why: string, output: string): Error =>
  new Error(
    `${[command.binary, ...command.args].join(" ")}\n  in ${command.cwd}\n  ${why}. It printed:\n${output}`,
  );

/** What it printed. Throws unless it exits 0 or says it is done. */
export function runToEnd(command: Command): Promise<Printed> {
  const { limit = 30_000, grace = 5_000, saysDone = () => false } = command;
  return new Promise((done, fail) => {
    // testbud:free-tier — each caller's `env` points the model at a scripted one.
    const child = spawn(command.binary, command.args, {
      cwd: command.cwd,
      env: command.env,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: limit,
      killSignal: "SIGKILL",
    });
    const out: string[] = [];
    const errors: string[] = [];
    let stop: NodeJS.Timeout | undefined;
    child.stdout.on("data", (d: Buffer) => {
      out.push(d.toString());
      if (saysDone(out.join("")))
        stop ??= setTimeout(() => child.kill("SIGKILL"), grace);
    });
    child.stderr.on("data", (d: Buffer) => errors.push(d.toString()));
    child.on("error", fail);
    child.on("close", (code, signal) => {
      clearTimeout(stop);
      const stdout = out.join("");
      const stderr = errors.join("");
      if (code === 0 || (signal === "SIGKILL" && saysDone(stdout)))
        done({ stdout, stderr });
      else
        fail(
          failure(
            command,
            signal === null
              ? `exited ${String(code)}`
              : `was stopped (${signal}) after ${String(limit)} ms at most`,
            `${stdout}${stderr}`,
          ),
        );
    });
  });
}
