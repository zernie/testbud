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

/** One run of the check for these harnesses, and what it annotated. */
function creep(files: BaselineFiles, harnesses = three, update = false) {
  const said: string[] = [];
  const result = checkContextCreep({
    ruleId: RULE,
    files,
    scope: ".",
    severity: "error",
    update,
    silent: true,
    limits: { instructions: 5 },
    measure: () =>
      measuredPerHarness(() => mapView(REPO, "/r"), harnesses, [
        { at: ".", abs: "/r" },
      ]),
    annotate: (level, message) => {
      if (level === "error") said.push(message);
    },
  });
  return { ...result, said };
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
    const { errors, notes } = creep(memory());
    expect({ errors, notes: notes.length }).toEqual({ errors: 0, notes: 1 });
  });

  it("recording holds a number for each, and then nothing is over", () => {
    const files = memory();
    creep(files, three, true);
    expect(recordedFor(files)).toEqual(sorted(NAMES));
    expect(creep(files).errors).toBe(0);
  });

  it.each(THREE.map((a) => ({ name: a.name, a })))(
    "recorded for $name alone: the others are findings, not notes",
    ({ name, a }) => {
      const files = memory();
      creep(files, [withoutRoots(a)], true);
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
    creep(files, three, true);
    creep(files, [withoutRoots(THREE[0])], true);
    expect(recordedFor(files)).toEqual(sorted(NAMES));
    expect(files.read(BASELINE_FILE)).toBeDefined();
  });
});
