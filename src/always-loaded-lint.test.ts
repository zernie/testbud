/**
 * The recorded baseline holds a number for each harness that reads the
 * repository: recording writes all of them, and one that is missing is a
 * finding, whoever's it is.
 */
import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import { measuredPerHarness } from "./always-loaded-measure.js";
import {
  checkContextCreep,
  readBaselineStore,
  type BaselineFiles,
} from "./always-loaded-lint.js";
import { BASELINE_FILE, storeOf } from "./core/baseline-store.js";
import { mapNonEmpty } from "./core/harness-evidence.js";
import { findingsIn, refusalLines, remindersIn } from "./lint-findings.js";
import { mapView } from "./core/map-view.js";
import { withoutRoots } from "./harness-selection.js";
import { THREE } from "./third-harness.test-support.js";

const RULE = "some-rule";
const NAMES = THREE.map((a) => a.name);
const sorted = (names: readonly string[]) =>
  [...names].sort((a, b) => a.localeCompare(b));
const three = mapNonEmpty(THREE, withoutRoots);

/** Every harness's instruction file, each over a limit of five. */
const REPO = Object.fromEntries(
  THREE.map((a) => [a.layout.instructionFile, "Use the npm scripts.\n"]),
);

/** The baseline files of a repository, in memory. */
function memory(): BaselineFiles {
  const files = new Map<string, string>();
  return {
    read: (path) => files.get(path),
    write: (path, text) => {
      files.set(path, text);
    },
    remove: (path) => {
      files.delete(path);
    },
    exists: () => true,
    harnessesOf: () => NAMES,
  };
}

/** One run of the check for these harnesses: its findings, and what it asks to run. */
function creep(
  files: BaselineFiles,
  harnesses = three,
  { update = false, max }: { update?: boolean; max?: number } = {},
) {
  const log = checkContextCreep({
    ruleId: RULE,
    files,
    scope: ".",
    severity: "error",
    update,
    limits: { instructions: 5 },
    max,
    measure: () =>
      measuredPerHarness(() => mapView(REPO, "/r"), harnesses, [
        { at: ".", abs: "/r" },
      ]),
  });
  return {
    found: findingsIn(log),
    said: log
      .flatMap((e) => e.annotations ?? [])
      .filter((a) => a.level === "error")
      .map((a) => a.message),
    notes: remindersIn(log),
    refused: refusalLines(log),
  };
}

/** Whose numbers the store holds for the root bundle. */
function recordedFor(files: BaselineFiles): readonly string[] {
  const onDisk = readBaselineStore(files);
  if (onDisk.kind === "read" && Result.isFailure(onDisk.result))
    throw new Error(onDisk.result.failure);
  return sorted(Object.keys(storeOf(onDisk)?.rules[RULE]["."] ?? {}));
}

describe("a baseline of several harnesses", () => {
  it("with no store at all the run only says how to record one", () => {
    const { found, notes } = creep(memory());
    expect(found).toEqual([]);
    expect(notes).toHaveLength(1);
  });

  it("recording holds a number for each, and then nothing is over", () => {
    const files = memory();
    creep(files, three, { update: true });
    expect(recordedFor(files)).toEqual(sorted(NAMES));
    expect(creep(files).found).toEqual([]);
  });

  it("refuses to record what is over the ceiling, on stderr and as an error", () => {
    const files = memory();
    const { found, refused } = creep(files, three, { update: true, max: 1 });
    expect(found.every((f) => f.kind === "error")).toBe(true);
    expect(refused).toHaveLength(THREE.length);
    // Guards: a refused run must leave the store as it was.
    expect(files.read(BASELINE_FILE)).toBeUndefined();
  });

  it.each(THREE.map((a) => ({ name: a.name, a })))(
    "recorded for $name alone: the others are findings, not notes",
    ({ name, a }) => {
      const files = memory();
      creep(files, [withoutRoots(a)], { update: true });
      expect(recordedFor(files)).toEqual([name]);
      // Guards: a harness declared later is never weighed, and nothing says so.
      const { said } = creep(files);
      expect(said).toHaveLength(THREE.length - 1);
      const missing = NAMES.filter((n) => n !== name);
      missing.forEach((n, i) => {
        expect(said[i]).toContain(`${n}: `);
      });
    },
  );

  it("a run for one harness leaves the numbers of the rest", () => {
    const files = memory();
    creep(files, three, { update: true });
    creep(files, [withoutRoots(THREE[0])], { update: true });
    expect(recordedFor(files)).toEqual(sorted(NAMES));
    expect(files.read(BASELINE_FILE)).toBeDefined();
  });
});
