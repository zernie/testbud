/**
 * TODO(#1438): delete this file. `lint` and `audit` still read a repository as
 * ONE harness, so until their scan covers the whole list they take the harness
 * they took before, and say so. Nothing else may import it.
 */
import { harnessWithBasis } from "./single-harness.js";
import type { ChosenHarnesses, SelectedHarness } from "./harness-selection.js";

/** The harness `lint` and `audit` read a repository as, and the line that says so. */
export interface FirstHarness {
  readonly harness: SelectedHarness;
  /** Set when the repository has more harnesses than the one read. */
  readonly notice: string | undefined;
}

/** How strongly the file that selected `h` points at it; 0 when no file did. */
const strengthOf = ({ adapter, basis }: SelectedHarness): number =>
  basis.kind === "evidence"
    ? adapter.detect((path) => path === basis.path).specificity
    : 0;

/**
 * The first DECLARED harness in the config's key order, else the one with the
 * strongest file of its own.
 */
export function firstHarnessUntilMergedScan(
  { harnesses }: ChosenHarnesses,
  declaredNames: readonly string[],
): FirstHarness {
  const harness =
    harnesses.find((h) => h.adapter.name === declaredNames.at(0)) ??
    harnesses.reduce((best, h) =>
      strengthOf(h) > strengthOf(best) ? h : best,
    );
  const found = harnesses.map(harnessWithBasis).join(", ");
  return {
    harness,
    notice:
      harnesses.length === 1
        ? undefined
        : `repo has several harnesses: ${found} — reading it as ${harness.adapter.name}; read another with --harness=`,
  };
}
