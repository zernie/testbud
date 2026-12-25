/** Findings about entries of one shared file, merged across harnesses. */
import { describe, expect, it } from "vitest";

import { mapView } from "./core/map-view.js";
import {
  FILE,
  odd,
  recordOf,
  SOURCES,
  withSources,
} from "./json-harness.test-support.js";
import { scanHarnesses } from "./scan-harnesses.js";
import { readerOf } from "./third-harness.test-support.js";

const REVIEW = "Reviews a pull request for correctness bugs.";

describe("two harnesses that each load another entry of one file", () => {
  // Two entries every check has the same thing to say about.
  const row = {
    about: `${REVIEW} ${"Reads every changed line. ".repeat(30)}`,
    text: "Then run `revew-code`.",
  };
  const agent = { model: "sonet", tools: ["Read", "WebFetch", "Bash"] };
  const team = {
    skills: { "review-code": row, "review-docs": row },
    agents: { one: agent, two: agent },
  };
  const files = { [FILE]: JSON.stringify(team) };
  const { dialect } = readerOf("CLAUDE.md");
  const header = { kind: "dropped" } as const;
  const only = (name: string, skill: string, unit: string) => ({
    layout: {
      ...withSources({
        skill: {
          discover: () => [
            { kind: "loaded", entry: { path: FILE, id: skill } },
          ],
          parse: () => ({ ...recordOf(skill, row), name: undefined, header }),
        },
        agent: {
          discover: () => [{ kind: "loaded", entry: { path: FILE, id: unit } }],
          parse: () => ({ ...recordOf(unit, agent), header }),
        },
      }),
      name,
    },
    dialect,
    roots: [],
  });
  const report = scanHarnesses(mapView(files, "/r"), [
    only("o1", "review-code", "one"),
    only("o2", "review-docs", "two"),
  ]);

  // Guards: a merge that tells findings apart by file and text, not by entry.
  it.each([
    ["frontmatterIssues", ["one", "two"]],
    ["frontmatterValueIssues", ["one", "two"]],
    ["skillMetaIssues", ["review-code", "review-docs"]],
    ["malformedFrontmatter", ["one", "review-code", "review-docs", "two"]],
    ["descriptionBudgetIssues", ["review-code", "review-docs"]],
    ["trifectaFindings", ["one", "review-code", "review-docs", "two"]],
  ] as const)("%s keeps the finding of each", (list, ids) => {
    const found = report[list].map((f) => [f.id, f.harnesses.length]);
    expect(Object.fromEntries(found)).toEqual(
      Object.fromEntries(ids.map((id) => [id, 1])),
    );
  });
});

// Guards: pairs of entries of one file told apart by the file alone.
it("two harnesses with different look-alike pairs have two findings", () => {
  const about = { about: REVIEW };
  const files = {
    [FILE]: JSON.stringify({ skills: { x: about, y: about, z: about } }),
  };
  const pair = (name: string, ids: readonly string[]) => ({
    layout: {
      ...withSources({
        skill: {
          ...SOURCES.skill,
          discover: () =>
            ids.map((id) => ({ kind: "loaded", entry: { path: FILE, id } })),
        },
      }),
      name,
    },
    dialect: odd.dialect,
    roots: [],
  });
  const { descriptionOverlaps } = scanHarnesses(mapView(files, "/r"), [
    pair("o1", ["x", "y"]),
    pair("o2", ["x", "z"]),
  ]);
  expect(descriptionOverlaps.map((o) => [o.ids, o.harnesses])).toEqual([
    [["x", "y"], ["o1"]],
    [["x", "z"], ["o2"]],
  ]);
});
