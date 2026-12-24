/**
 * Naming the harnesses a line of a text report is about, only where it tells
 * the reader something: a repository one harness reads never names it, and a
 * fact true of every harness that reads the repository names none.
 */
import type { NonEmpty } from "./core/harness-evidence.js";

/** The harnesses a report was made under. */
interface UnderHarnesses {
  readonly harnesses: NonEmpty<{ readonly name: string }>;
}

/** ` [name, name]` for a fact some of the report's harnesses do not share. */
export function heldLabel(
  report: UnderHarnesses,
  item: { readonly harnesses: NonEmpty<string> },
): string {
  return item.harnesses.length === report.harnesses.length
    ? ""
    : ` [${item.harnesses.join(", ")}]`;
}

/** Each harness's own lines, headed by its name when there are several. */
export function linesPerHarness<H extends { readonly name: string }>(
  report: { readonly harnesses: NonEmpty<H> },
  linesOf: (harness: H) => readonly string[],
): readonly string[] {
  return report.harnesses.flatMap((h) => {
    const lines = linesOf(h);
    return report.harnesses.length === 1 || lines.length === 0
      ? lines
      : [`Under ${h.name}:`, ...lines];
  });
}
