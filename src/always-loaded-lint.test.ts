/**
 * The recorded baseline holds a number for each harness that reads the
 * repository: recording writes all of them, and one that is missing is a
 * finding, whoever's it is.
 */
import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import { measuredPerHarness } from "./always-loaded-measure.js";
import { alwaysLoaded } from "./always-loaded-fact.js";
import {
  legacyLine,
  readBaselineStore,
  updateBaseline,
  type BaselineFiles,
  type LoadedAtStart,
} from "./always-loaded-lint.js";
import { BASELINE_FILE, storeOf } from "./core/baseline-store.js";
import { legacyBaselineFiles } from "./core/legacy-baseline.js";
import { mapNonEmpty, type NonEmpty } from "./core/harness-evidence.js";
import { findingsIn, refusalLines } from "./lint-findings.js";
import { mapView } from "./core/map-view.js";
import { withoutRoots, type DeclaredHarness } from "./harness-selection.js";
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

/** The limits every instruction file here is over. */
const LIMITS = { limits: { instructions: 5 } };

/** What these harnesses load, compared with the store of `files`. */
const loadedBy = (
  files: BaselineFiles,
  harnesses: NonEmpty<DeclaredHarness> = three,
): LoadedAtStart => ({
  ruleId: RULE,
  files,
  scope: ".",
  measured: () =>
    measuredPerHarness(() => mapView(REPO, "/r"), harnesses, [
      { at: ".", abs: "/r" },
    ]),
});

const update = (...args: Parameters<typeof loadedBy>) =>
  updateBaseline(loadedBy(...args), LIMITS);

/** The comparison's lines of one kind. */
const said = (
  files: BaselineFiles,
  is: ReturnType<typeof alwaysLoaded>[number]["is"],
): readonly string[] =>
  alwaysLoaded(loadedBy(files), LIMITS)
    .filter((l) => l.is === is)
    .map((l) => l.text);

/** Whose numbers the store holds for the root bundle. */
function recordedFor(files: BaselineFiles): readonly string[] {
  const onDisk = readBaselineStore(files);
  if (onDisk.kind === "read" && Result.isFailure(onDisk.result))
    throw new Error(onDisk.result.failure);
  return sorted(Object.keys(storeOf(onDisk)?.rules[RULE]["."] ?? {}));
}

describe("a baseline of several harnesses", () => {
  it("with no store at all the run only says how to record one", () => {
    expect(said(memory(), "over")).toEqual([]);
    expect(said(memory(), "remind")).toHaveLength(1);
  });

  it("recording holds a number for each, and then nothing is over", () => {
    const files = memory();
    expect(refusalLines(update(files))).toEqual([]);
    expect(recordedFor(files)).toEqual(sorted(NAMES));
    expect(said(files, "over")).toEqual([]);
  });

  it("refuses to record what is over the ceiling, on stderr and as an error", () => {
    const files = memory();
    const log = updateBaseline(loadedBy(files), { ...LIMITS, max: 1 });
    expect(findingsIn(log).map((f) => f.kind)).toEqual(
      THREE.map(() => "error"),
    );
    expect(refusalLines(log)).toHaveLength(THREE.length);
    // Guards: a refused run must leave the store as it was.
    expect(files.read(BASELINE_FILE)).toBeUndefined();
  });

  it.each(THREE.map((a) => ({ name: a.name, a })))(
    "recorded for $name alone: the others are findings, not notes",
    ({ name, a }) => {
      const files = memory();
      update(files, [withoutRoots(a)]);
      expect(recordedFor(files)).toEqual([name]);
      // Guards: a harness declared later is never weighed, and nothing says so.
      const over = said(files, "over");
      expect(over).toHaveLength(THREE.length - 1);
      const missing = NAMES.filter((n) => n !== name);
      missing.forEach((n, i) => {
        expect(over[i]).toContain(`${n}: `);
      });
    },
  );

  it("a run for one harness leaves the numbers of the rest", () => {
    const files = memory();
    update(files);
    update(files, [withoutRoots(THREE[0])]);
    expect(recordedFor(files)).toEqual(sorted(NAMES));
    expect(files.read(BASELINE_FILE)).toBeDefined();
  });

  it("an old baseline file is a finding and a thing to run", () => {
    const files = memory();
    const [old] = legacyBaselineFiles(RULE);
    files.write(old, "{}");
    expect(said(files, "over")).toContain(legacyLine(old).text);
    expect(said(files, "remind")).toEqual([legacyLine(old).text]);
  });
});
