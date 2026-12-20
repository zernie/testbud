/**
 * The facts of the process testbud runs in, as a root reads them once
 * (`src/host/process-facts.io.ts`) and hands in: what the code below a root
 * would otherwise read off the `process` global.
 */

/** This process, as a root read it. */
export interface ProcessFacts {
  /** The environment, copied at the read: later writes to `process.env` do not reach it. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The working directory. */
  readonly cwd: string;
  /** The operating system, as Node names it. */
  readonly platform: NodeJS.Platform;
  /** This node binary. */
  readonly execPath: string;
}
