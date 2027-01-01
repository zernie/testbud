/**
 * The answer of a rule that asks a test of one kind of surface: its findings,
 * and what is said of the whole count beside them.
 */
import type { Answer } from "./finding.js";
import type { UntestedSurfaces } from "./repo-facts.js";

/** What a rule about surfaces of `kind` says of the ones with no test. */
export const missingTests = (
  kind: UntestedSurfaces["untested"][number]["surface"],
  { untested, notes }: UntestedSurfaces,
): Answer => [
  ...untested
    .filter(({ surface }) => surface === kind)
    .map(({ path, suggestedTest, harnesses }) => ({
      kind: "finding" as const,
      path,
      subject: path,
      message: `${kind} ships without a test or eval; add e.g. ${suggestedTest}`,
      harnesses,
    })),
  ...notes,
];
