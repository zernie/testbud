/**
 * `context-creep` as a rule module: what is over counts against the
 * repository; what holds and what to run are printed and counted by nobody.
 */
import { describe, expect, it } from "vitest";

import type { RepoFacts } from "../core/rule.js";
import { contextCreep } from "./context-creep.js";

type Loaded = ReturnType<RepoFacts["alwaysLoaded"]>;

const found = (...loaded: Loaded) =>
  contextCreep.findings({ alwaysLoaded: () => loaded }, undefined);

describe("context-creep", () => {
  it("says what is over about the repository, under its harness", () => {
    expect(
      found({ is: "over", text: "grew", harnesses: ["reads-it"] }),
    ).toEqual([
      { kind: "repository", message: "grew", harnesses: ["reads-it"] },
    ]);
    expect(found({ is: "over", text: "grew" })[0]).not.toHaveProperty(
      "harnesses",
    );
  });

  it("keeps what holds and what to run out of the findings", () => {
    expect(
      found(
        { is: "fine", text: "held" },
        { is: "note", text: "over, and not recorded" },
        { is: "remind", text: "record" },
      ),
    ).toEqual([
      { kind: "holds", message: "held" },
      { kind: "info", message: "over, and not recorded" },
      { kind: "reminder", message: "record" },
    ]);
  });

  it("measures against the limits the config sets", () => {
    const asked = (options: Parameters<typeof contextCreep.findings>[1]) =>
      contextCreep.findings(
        {
          alwaysLoaded: (limits) => [
            { is: "fine", text: String(limits.max ?? "harness's") },
          ],
        },
        options,
      );
    expect(asked({ max: 7 })).toMatchObject([{ message: "7" }]);
    expect(asked(undefined)).toMatchObject([{ message: "harness's" }]);
  });
});
