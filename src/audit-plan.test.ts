/** What one audit run reads, before anything is graded. */
import { mergeAll } from "remeda";
import { describe, expect, it } from "vitest";

import { planAudit, type AuditRequest } from "./audit-plan.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { mapNonEmpty } from "./core/harness-evidence.js";
import { mapView } from "./core/map-view.js";
import { excludeSet, type ExcludeSet } from "./exclude.js";
import { withoutRoots } from "./harness-selection.js";
import {
  MARKET,
  market,
  OWN,
  owning,
  rules,
  sharing,
  skills,
  type Files,
} from "./testing/setup-files.test-support.js";
import { THREE } from "./third-harness.test-support.js";

const planned = (files: Files, over: Partial<AuditRequest> = {}) =>
  planAudit({
    dirs: ["/r"],
    single: false,
    readers: [withoutRoots(owning), withoutRoots(sharing)],
    excludes: excludeSet("/r", []),
    viewOf: () => mapView(files, "/r"),
    hasFiles: () => false,
    ...over,
  });
const ONE = { ...market(MARKET, { p: "./a" }), "a/x.md": "x" };
const TWO = { ...market(MARKET, { p: "./a", q: "./b" }), "a/x": "", "b/x": "" };

describe("the directory an audit reports on", () => {
  it("is the one plugin, under the harness that lists it", () => {
    const plan = planned(ONE);
    expect(plan).toMatchObject({
      kind: "one",
      dir: "/r/a",
      beside: { setups: [] },
    });
    expect(plan.listedBy?.name).toBe(owning.name);
  });

  it("is the project with the plugin beside it, when it has files", () => {
    const plan = planned(ONE, { hasFiles: () => true });
    expect(plan).toMatchObject({
      kind: "one",
      dir: "/r",
      beside: { root: "/r", setups: [{ dir: "a" }] },
    });
  });

  it("is the named directory with --single, whatever it lists", () => {
    // Guards: a command that asks for the project answered with a ranking.
    expect(planned(TWO, { single: true })).toMatchObject({
      kind: "one",
      dir: "/r",
    });
  });

  it("is every listed plugin of a ranking", () => {
    expect(planned(TWO)).toMatchObject({
      kind: "ranking",
      dirs: ["/r/a", "/r/b"],
      hasOwnProject: false,
    });
  });

  it("is each directory named, when several are", () => {
    expect(planned({}, { dirs: ["/x", "/y"] })).toEqual({
      kind: "ranking",
      dirs: ["/x", "/y"],
      hasOwnProject: false,
      beside: { root: "/x", setups: [] },
    });
  });
});

describe("the project's own files", () => {
  /** The files the plan leaves out when it asks whether the project has any. */
  const leftOut = (files: Files, path: string): boolean => {
    const asked: ExcludeSet[] = [];
    planned(files, {
      hasFiles: (excludes) => {
        asked.push(excludes);
        return true;
      },
    });
    return asked.some((excludes) => excludes.explain(path) !== null);
  };

  it("are asked for without the listed plugins' folders", () => {
    // Guards: a repository that is one plugin graded as a project by its files.
    expect(leftOut(ONE, "a/x.md")).toBe(true);
    expect(leftOut(ONE, "ab/x.md")).toBe(false);
  });

  it("include a plugin in a folder the project loads from", () => {
    const files = {
      ...market(MARKET, { p: `./${OWN}/cut` }),
      ...skills(OWN, ["cut"]),
      ...rules("CLAUDE.md"),
    };
    // Guards: skills a harness loads for the project left out of its report.
    expect(leftOut(files, `${OWN}/cut/SKILL.md`)).toBe(false);
  });
});

describe("the harness a listed plugin is read under", () => {
  const listingOf = ({ name }: HarnessAdapter): string =>
    `.${name}/market.json`;
  const three = mapNonEmpty(THREE, (a) =>
    withoutRoots({
      ...a,
      layout: { ...a.layout, marketplaces: [listingOf(a)] },
    }),
  );
  const listedBy = (...by: readonly HarnessAdapter[]) =>
    planned(
      mergeAll([
        { "a/x.md": "x" },
        ...by.map((a) => market(listingOf(a), { p: "./a" })),
      ]),
      { readers: three },
    ).listedBy?.name;

  it.each(THREE)("is $name when only it lists one", (adapter) => {
    expect(listedBy(adapter)).toBe(adapter.name);
  });

  it("is nobody's alone when two list it", () => {
    expect(listedBy(owning, sharing)).toBeUndefined();
  });
});
