/** What every unit inherits from its session is said once for the plugin. */
import { expect, it } from "vitest";

import { placed } from "../testing/rule-set.test-support.js";
import type { GradedItem, Level } from "./grade-answer.js";
import { inheritedAsOne } from "./inherited-finding.js";

const unit = (path: string, sev: Level, harness: string): GradedItem => ({
  kind: "finding",
  sev,
  found: placed(path, { inherited: true, harnesses: [harness] }),
});
const own: GradedItem = { kind: "finding", sev: "warn", found: placed("o.md") };
const say = (found: readonly unknown[]) => `${String(found.length)} units`;

it("says the inherited ones as one, at the worst level, under each harness once", () => {
  const said = [
    unit("a.md", "warn", "two"),
    own,
    unit("b.md", "error", "one"),
    unit("c.md", "warn", "two"),
  ];
  expect(inheritedAsOne(say, said)).toEqual([
    {
      kind: "repository",
      message: "3 units",
      harnesses: ["one", "two"],
      sev: "error",
    },
    own,
  ]);
  expect(inheritedAsOne(say, [unit("a.md", "warn", "two")])).toMatchObject([
    { sev: "warn" },
  ]);
});

it("leaves the rest as it is, and a rule that has no words for them", () => {
  const said = [unit("a.md", "warn", "one")];
  expect(inheritedAsOne(say, [own])).toEqual([own]);
  expect(inheritedAsOne(undefined, said)).toEqual(said);
});
