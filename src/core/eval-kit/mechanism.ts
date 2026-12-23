/**
 * What an eval asks of a harness that needs a MECHANISM there (a hook that
 * denies a call, a PATH its commands see, a directory or a home its agent
 * starts in), and the one sentence that refuses it where the adapter declares
 * none or says it cannot. Read by the support table (`./field-support.ts`) and
 * by the eval's `env.home` (`../run-home.ts`), so the two never say it
 * differently.
 *
 * Pure.
 */
import type { RunDefaults } from "../live-driver.js";

/** The `RunDefaults` fields that declare a mechanism. */
type MechanismKey = Extract<keyof RunDefaults, `experimental_${string}`>;

/** Something an eval asks for that a harness needs a mechanism to do. */
export interface Mechanism {
  /** The field that asks for it, as its author writes it. */
  readonly field: string;
  /** What the harness cannot do, as the refusal says it. */
  readonly cannot: string;
  /** Where its adapter declares how it does it. */
  readonly declaredAs: MechanismKey;
}

/**
 * Why the harness has no way to do what `m` asks, or undefined. An adapter
 * that declares nothing is refused too (fail closed).
 */
export function mechanismRefusal(
  m: Mechanism,
  on: {
    readonly harness: string;
    readonly defaults?: Pick<RunDefaults, MechanismKey>;
  },
): string | undefined {
  const how = on.defaults?.[m.declaredAs];
  if (how !== undefined && how.kind !== "refused") return undefined;
  const why =
    how?.why ??
    `its adapter declares no way to (\`runDefaults.${m.declaredAs}\`)`;
  return `${m.field}: the ${on.harness} harness cannot ${m.cannot} here (${why}): drop ${m.field}, or run this eval on a harness that takes it`;
}
