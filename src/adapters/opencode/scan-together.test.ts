/**
 * A third harness beside the registered ones (vitest, unit tier, nothing
 * spawned): the prototype adapter is scanned with them and merged into one
 * report, so the merged scan is held by a real layout no test here was written
 * around, not by copies of one.
 */
import { afterEach, expect, it } from "vitest";

import { cleanupTmpDir } from "../../core/test-utils.js";
import {
  factsOf,
  heldBy,
  ordersOf,
  readBy,
  REGISTERED,
  repoOnDisk,
  scanUnder,
  skillAt,
  skillText,
} from "../../testing/shared-repo.test-support.js";
import { opencodeAdapter } from "./adapter.js";

const own = readBy(opencodeAdapter);
const [first, ...rest] = REGISTERED;
const ALL = [first, ...rest, own] as const;
const NAMES = ALL.map((h) => h.layout.name).sort((a, b) => a.localeCompare(b));

let dir = "";
afterEach(() => {
  cleanupTmpDir(dir);
});

it("shares, keeps apart and claims with the registered harnesses", () => {
  // Guards: a merge that holds for the pair it was written with and not for a third layout.
  dir = repoOnDisk({
    files: {
      "shared/SKILL.md": skillText("shared"),
      [skillAt(first, "pair").file]: skillText("pair"),
      [skillAt(own, "own").file]: skillText("own"),
      [opencodeAdapter.layout.instructionFile]: "# Rules\n",
    },
    links: {
      ...Object.fromEntries(
        ALL.map((h) => [skillAt(h, "shared").dir, "shared"]),
      ),
      [skillAt(own, "pair").dir]: skillAt(first, "pair").dir,
    },
  });
  const report = scanUnder(dir, ALL);
  expect(new Map(heldBy(report.skills))).toEqual(
    new Map([
      ["shared", NAMES],
      [
        "pair",
        NAMES.filter((n) => [first, own].some((h) => h.layout.name === n)),
      ],
      ["own", [own.layout.name]],
    ]),
  );
  expect(report.unclaimedSurfaces).toEqual([]);
  expect(report.harnesses.map((h) => h.read.skills)).toEqual([
    2,
    ...rest.map(() => 1),
    3,
  ]);
  const said = ordersOf(ALL).map((order) => factsOf(scanUnder(dir, order)));
  for (const facts of said) expect(facts).toEqual(said[0]);
});
