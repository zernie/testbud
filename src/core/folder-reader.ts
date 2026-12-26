/**
 * Who reads a folder of skills, agents or commands that no harness of the run
 * reads: the one place that tells "another agent does" from "testbud does not
 * know".
 */
import { nonEmpty, type NonEmpty } from "./harness-evidence.js";
import type { UnclaimedSurfaceFinding } from "./surface-discovery.js";

/** Who reads a folder that no harness of the run reads. */
export type FolderReader =
  | { readonly kind: "known"; readonly by: NonEmpty<string> }
  | { readonly kind: "unknown" };

/**
 * Who reads the folder of a finding, as far as testbud knows.
 *
 * Unknown is not a verdict. That no layout names a folder says something about
 * testbud, not about the repository: agents change where they read files, and
 * a tool testbud has never met may load this one. So "never loads" needs a
 * positive rule that carries its reason, as `NotLoadedReason` and the scan's
 * `notLoadedSurfaces` do. Every other folder is unknown: it costs no points,
 * and it stays on the report with the way to declare it, since silence would
 * read as "checked and clean".
 */
export function folderReader({
  readBy,
}: Pick<UnclaimedSurfaceFinding, "readBy">): FolderReader {
  const by = nonEmpty(readBy);
  return by ? { kind: "known", by } : { kind: "unknown" };
}
