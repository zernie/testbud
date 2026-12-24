/**
 * The one door from a repository's harnesses to a single one, for a command
 * that can run only one (an eval, a trigger-rate measurement): the only harness,
 * or a refusal that names every way to say which (#1438). It never picks.
 *
 * `local/no-first-harness` refuses reading one harness off a selection's list
 * anywhere else, so a command meets the second harness here or goes over both.
 */
import {
  basisText,
  harnessRefusal,
  harnessesSnippet,
  isNeedsChoice,
  type HarnessSelection,
  type SelectedHarness,
} from "./harness-selection.js";

/** The harness to run, or what to print instead of running. */
export type SingleHarness =
  | { readonly kind: "one"; readonly harness: SelectedHarness }
  | { readonly kind: "refused"; readonly message: string };

/** `claude-code (from CLAUDE.md)`: a harness, and what selected it. */
export const harnessWithBasis = (h: SelectedHarness): string =>
  `${h.adapter.name} (from ${basisText(h.basis)})`;

/** How to name `h`: for one run, or for good. */
const waysToName = ({ adapter }: SelectedHarness): string =>
  `  --harness=${adapter.name}, or in .testbudrc.json: ${harnessesSnippet([adapter.name])}`;

/** Why a command that runs one harness stops at several, and how to name one. */
function severalRefusal(harnesses: readonly SelectedHarness[]): string {
  const found = harnesses.map(harnessWithBasis).join(", ");
  return [
    `✗ this command runs one harness, and this repo has several: ${found}. Name one:`,
    ...harnesses.map(waysToName),
  ].join("\n");
}

/**
 * The only harness of `sel`, or a refusal: naming each one when there are
 * several, and the fix for a repository that chose none ({@link harnessRefusal}).
 */
export function singleHarness(
  sel: HarnessSelection,
  where: Readonly<{ target: string; cwd: string }>,
): SingleHarness {
  if (isNeedsChoice(sel))
    return { kind: "refused", message: harnessRefusal(sel, where) };
  const [harness, ...others] = sel.harnesses;
  return others.length === 0
    ? { kind: "one", harness }
    : { kind: "refused", message: severalRefusal(sel.harnesses) };
}
