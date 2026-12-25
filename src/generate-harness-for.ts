/**
 * `testbud generate harness` for a repository several harnesses read. The file
 * holds what one harness's dialect makes of the subagents, so it is generated
 * under each harness that has subagents, and written only when they agree
 * (#1438).
 */
import type { HarnessAdapter } from "./core/adapter.js";
import {
  generateHarness,
  type GenerateHarnessOptions,
  type GenerateHarnessResult,
  type HarnessModel,
} from "./core/generate-harness.js";
import { nonEmpty, type NonEmpty } from "./core/harness-evidence.js";
import { foldersOf } from "./core/layout-lists.js";

/** The one file every harness agrees on, or why there is none. */
export type AgreedHarnessFile =
  | { readonly kind: "agreed"; readonly result: GenerateHarnessResult }
  | { readonly kind: "refused"; readonly message: string };

/** A harness of the repository. */
interface Reader {
  readonly adapter: HarnessAdapter;
}

const readsSubagents = ({ adapter }: Reader): boolean =>
  foldersOf(adapter.layout, "agent").length > 0;

/** Why nothing is written: `names` make different files of the same specs. */
function disagreement(names: readonly string[]): string {
  const flags = names.map((n) => `--harness=${n}`).join(" or ");
  return `✗ ${names.join(", ")} give the subagents here different capabilities, and the file holds one answer. Name the harness: ${flags}`;
}

/** Generate the file under each of `harnesses` that has subagents. */
export function harnessFileFor(
  model: HarnessModel,
  harnesses: NonEmpty<Reader>,
  options: Omit<GenerateHarnessOptions, "dialect">,
): AgreedHarnessFile {
  const readers = nonEmpty(harnesses.filter(readsSubagents)) ?? harnesses;
  const under = ({ adapter }: Reader): GenerateHarnessResult =>
    generateHarness(model, { ...options, dialect: adapter.dialect });
  const [first, ...rest] = readers;
  const result = under(first);
  return rest.every((r) => under(r).gen === result.gen)
    ? { kind: "agreed", result }
    : {
        kind: "refused",
        message: disagreement(readers.map((r) => r.adapter.name)),
      };
}
