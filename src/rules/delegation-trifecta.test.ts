/**
 * `delegation-trifecta` as a rule module: one finding per subagent, at its
 * file, opened by its name; no file where the name does not say which.
 */
import { describe, expect, it } from "vitest";

import type { ScanInput } from "../core/rule.js";
import { ruleInput } from "../testing/rule-input.test-support.js";
import { delegationTrifecta } from "./delegation-trifecta.js";

type Risk = ScanInput["delegationRisks"][number];
const risk: Risk = {
  path: "agents/triager.md",
  finding: { name: "triager", message: "the chain leaks" },
  harnesses: ["reads-it"],
};
const answer = (...delegationRisks: readonly Risk[]) =>
  delegationTrifecta.findings(ruleInput({ delegationRisks }));

describe("delegation-trifecta", () => {
  it("names the subagent's file and opens the sentence with its name", () => {
    expect(answer(risk)).toEqual([
      {
        kind: "finding",
        path: "agents/triager.md",
        subject: "triager",
        message: "triager: the chain leaks",
        harnesses: ["reads-it"],
      },
    ]);
  });

  it("names which agent of a file that holds several", () => {
    expect(answer({ ...risk, id: "b" })[0]).toMatchObject({ id: "b" });
  });

  it("names no file where two agents share the name", () => {
    // Guards: a finding sent to whichever of the two files came last.
    expect(answer({ ...risk, path: "" })).toEqual([
      {
        kind: "repository",
        message: "triager: the chain leaks",
        harnesses: ["reads-it"],
      },
    ]);
  });

  it("is silent where no chain holds all three", () => {
    expect(answer()).toEqual([]);
  });
});
