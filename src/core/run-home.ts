/**
 * Whether the files an eval's `env.home` declares reach the agent. A harness
 * whose agent reads the person's own home would run without them and report a
 * number for a home nobody read, so such an eval is refused before any run.
 *
 * Pure.
 */
import { mechanismRefusal } from "./eval-kit/mechanism.js";
import type { RunDefaults } from "./live-driver.js";

/** The part of an eval's `env` this reads. */
export interface HomedEnv {
  readonly kind: string;
  readonly home?: unknown;
}

/** The harness an eval runs on, and what its adapter declares of a run. */
export interface HomeTarget {
  readonly harness: string;
  readonly defaults?: Pick<RunDefaults, "experimental_home">;
}

/**
 * Why `env.home` would never reach the agent on `on`, or undefined. An adapter
 * that declares nothing is refused too (fail closed).
 */
export const homeRefusal = (
  env: HomedEnv | undefined,
  on: HomeTarget,
): string | undefined =>
  env?.home === undefined
    ? undefined
    : mechanismRefusal(
        {
          field: "env.home",
          cannot: "give its agent the home testbud lays",
          declaredAs: "experimental_home",
        },
        on,
      );
