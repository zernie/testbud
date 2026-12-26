/** Which setup an audit reports on: the table in `docs/audit.md`, row by row. */
import { expect, it } from "vitest";

import { auditTarget } from "./audit-target.js";
import { mapView } from "./core/map-view.js";
import { repoSetups } from "./repo-setups.js";
import {
  enabling,
  MARKET,
  market,
  owning,
  type Files,
} from "./testing/setup-files.test-support.js";

const FOLDERS = { "a/x.md": "x", "b/x.md": "x" };
const targetOf = (files: Files, hasOwn: boolean) =>
  auditTarget(
    repoSetups(mapView({ ...FOLDERS, ...files }, "/r"), {
      layouts: [owning.layout],
    }),
    () => hasOwn,
  );
const listing = (...sources: readonly string[]): Files =>
  market(
    MARKET,
    Object.fromEntries(sources.map((s, i) => [`p${String(i)}`, s])),
  );

it.each([
  { files: {}, hasOwn: true, target: { kind: "project" } },
  { files: {}, hasOwn: false, target: { kind: "project" } },
  { files: listing("./a"), hasOwn: true, target: { kind: "project" } },
  {
    files: listing("./a"),
    hasOwn: false,
    target: { kind: "plugin", dir: "a" },
  },
  {
    files: listing("./a", "./b"),
    hasOwn: true,
    target: { kind: "ranking", dirs: ["a", "b"], hasOwnProject: true },
  },
  {
    files: listing("./a", "./b"),
    hasOwn: false,
    target: { kind: "ranking", dirs: ["a", "b"], hasOwnProject: false },
  },
  // One folder listed twice is one plugin.
  {
    files: listing("./a", "./a"),
    hasOwn: false,
    target: { kind: "plugin", dir: "a" },
  },
  // The root is a plugin itself: it is the project, whatever it has.
  { files: listing("./"), hasOwn: false, target: { kind: "project" } },
  {
    files: listing("./", "./a"),
    hasOwn: true,
    target: { kind: "ranking", dirs: [".", "a"], hasOwnProject: false },
  },
  // Guards: a grade that depends on what a machine trusts.
  {
    files: {
      ...enabling("p@shelf", "a"),
      ...market(`a/${MARKET}`, { p: "./" }),
    },
    hasOwn: false,
    target: { kind: "project" },
  },
])("$target.kind for $files, own files: $hasOwn", (row) => {
  expect(targetOf(row.files, row.hasOwn)).toEqual(row.target);
});
