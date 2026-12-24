/**
 * A command that runs one harness gets the only one, or a refusal that says how
 * to name each of the others — with two harnesses, and with three.
 */
import { describe, expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import {
  mapNonEmpty,
  nonEmpty,
  type NonEmpty,
} from "./core/harness-evidence.js";
import type {
  ChosenHarnesses,
  HarnessBasis,
  SelectedHarness,
} from "./harness-selection.js";
import { singleHarness } from "./single-harness.js";
import { THREE } from "./third-harness.test-support.js";

const HERE = { target: "/repo", cwd: "/repo" };

const chosen = (
  adapters: NonEmpty<HarnessAdapter>,
  basis: HarnessBasis,
): ChosenHarnesses => ({
  kind: "chosen",
  harnesses: mapNonEmpty(
    adapters,
    (adapter): SelectedHarness => ({ adapter, roots: [], basis }),
  ),
});

const BASES: readonly HarnessBasis[] = [
  { kind: "config" },
  { kind: "evidence", path: "some/file" },
];

/** What a refusal prints; fails the test when a harness was picked. */
function refusalOf(sel: Parameters<typeof singleHarness>[0]): string {
  const answer = singleHarness(sel, HERE);
  if (answer.kind === "one")
    throw new Error(`picked ${answer.harness.adapter.name}`);
  return answer.message;
}

const SEVERAL = [THREE.slice(0, 2), THREE].flatMap((adapters) =>
  BASES.map((basis) => ({ count: adapters.length, adapters, basis })),
);

describe("singleHarness", () => {
  it.each(THREE.map((a) => ({ name: a.name, adapter: a })))(
    "$name alone is the one, with what selected it",
    ({ adapter }) => {
      const sel = chosen([adapter], { kind: "config" });
      expect(singleHarness(sel, HERE)).toEqual({
        kind: "one",
        harness: { adapter, roots: [], basis: { kind: "config" } },
      });
    },
  );

  it.each(SEVERAL)(
    "$count harnesses by $basis.kind are refused, each named with its flag and its config",
    ({ adapters, basis }) => {
      const several = nonEmpty(adapters);
      if (several === undefined) throw new Error("no harness");
      // Guards: a command that can run one harness quietly runs the first (#1438).
      const message = refusalOf(chosen(several, basis));
      for (const { name } of adapters) {
        expect(message).toContain(`--harness=${name}`);
        expect(message).toContain(
          JSON.stringify({ harnesses: { [name]: {} } }),
        );
      }
    },
  );

  it("no choice is refused with a command per candidate", () => {
    const message = refusalOf({
      kind: "needs-choice",
      reason: "none",
      candidates: THREE,
      paths: [],
      unsupported: [],
      loadable: [],
    });
    for (const { name } of THREE)
      expect(message).toContain(`--harness=${name}`);
  });
});
