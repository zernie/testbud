/**
 * Every charge `audit` makes on the stored slices of real repositories
 * (`test/dogfood/`) has a checked answer in `test/real-repos/answers.json`, and
 * the two data files are whole. Offline; the whole repositories are
 * `./real-repos.whole.test.ts`.
 */
import { readdirSync } from "node:fs";

import { difference } from "remeda";
import { describe, expect, it } from "vitest";

import {
  disagreements,
  fileProblems,
  readAnswers,
} from "./testing/real-repos-answers.test-support.js";
import { auditStored } from "./testing/real-repos-audit.test-support.js";
import {
  allPlaces,
  DOGFOOD,
  placeKey,
  readProblems,
  readRealRepos,
} from "./testing/real-repos-list.test-support.js";

const list = readRealRepos();
const answers = readAnswers();
const slices = list.repos.flatMap((repo) =>
  (repo.stored ?? []).map((stored) => ({ repo, stored })),
);

describe("a stored slice is charged for what the answers say", () => {
  it.each(slices)("$stored.slice", async ({ repo, stored }) => {
    const audits = await auditStored(repo, stored);
    const places = audits.map((a) => a.read);
    // Guards: a slice the audit stopped reading, which is charged for nothing.
    expect(places.flatMap((now) => readProblems(list, now))).toEqual([]);
    const charges = audits.flatMap((a) => a.charges);
    expect(disagreements(answers.answers, { places, charges })).toEqual([]);
  });
});

/** The same names, each as often. */
function expectSame(a: readonly string[], b: readonly string[]): void {
  expect(difference(a, b)).toEqual([]);
  expect(difference(b, a)).toEqual([]);
}

describe("the list and the answers", () => {
  it("hold together", () => {
    expect(fileProblems(answers)).toEqual([]);
  });

  it("pin what is read in every folder of the list, and in no other", () => {
    expectSame(list.read.map(placeKey), allPlaces(list).map(placeKey));
  });

  it("answer for no folder outside the list", () => {
    const listed = new Set(allPlaces(list).map(placeKey));
    const outside = answers.answers.filter((a) => !listed.has(placeKey(a)));
    expect(outside).toEqual([]);
  });

  it("name every stored slice, each at the commit its folder says", () => {
    const onDisk = readdirSync(DOGFOOD).filter((name) => name.includes("@"));
    expectSame(
      slices.map((s) => s.stored.slice),
      onDisk,
    );
    const elsewhere = slices.filter(
      ({ repo, stored }) =>
        !(stored.commit ?? repo.commit).startsWith(
          stored.slice.split("@")[1] ?? "-",
        ),
    );
    expect(elsewhere).toEqual([]);
  });
});
