/**
 * What a run asked for against what its harness says it started with, as pure
 * rules: a difference is a setup failure, and a harness that says nothing is
 * no difference.
 */
import { describe, expect, it } from "vitest";

import {
  onFake,
  TAKES_ALL,
  TAKES_TOOLS,
} from "./eval-kit/fake-run.test-support.js";
import type { StartedWith } from "./eval-driver.js";
import type { PlannedRequest } from "./eval-kit/planned-request.js";
import { askedStart, NOTHING_ASKED, startLoss } from "./started-with.js";

const asked = (request: Omit<PlannedRequest, "prompt">) =>
  askedStart(request, TAKES_ALL);

const lossOf = (
  request: Omit<PlannedRequest, "prompt">,
  started: StartedWith,
): string | undefined =>
  startLoss(
    { experimental_startedWith: { state: "reported", value: started } },
    asked(request),
  )?.why;

describe("the built-in tools a run started with", () => {
  it.each([
    ["the same names in another order", ["Read", "Bash"], ["Bash", "Read"]],
    ["an MCP server's tools beside them", ["Read"], ["Read", "mcp__a__b"]],
    ["a name the harness reports under another", ["Alias"], ["Renamed"]],
    ["none, where none was asked", [], []],
  ])("pass on %s", (_what, tools, have) => {
    // Guards: silent on correct, for each way two equal starts are spelled.
    expect(lossOf({ tools }, { tools: have })).toBeUndefined();
  });

  it.each([
    ["a mistyped name dropped", ["Read", "Bsah"], ["Read"]],
    ["every tool dropped", ["Bsah"], []],
    ["more tools than asked", ["Read"], ["Bash", "Read"]],
  ])("lose the run on %s", (_what, tools, have) => {
    // Guards (P1, #1401): a run with other tools than its request says published a number.
    expect(lossOf({ tools }, { tools: have })).toBeDefined();
  });

  it("are not compared where the run named none, or the harness printed none", () => {
    // Guards: a harness that cannot tell never fails a run.
    expect(lossOf({}, { tools: ["Bash"] })).toBeUndefined();
    expect(lossOf({ tools: ["Read"] }, {})).toBeUndefined();
    expect(startLoss({}, asked({ tools: ["Read"] }))).toBeNull();
    expect(
      startLoss(
        {
          experimental_startedWith: {
            state: "unreported",
            harness: "h",
            why: "no init line",
          },
        },
        asked({ tools: ["Read"] }),
      ),
    ).toBeNull();
  });

  it("ask nothing of a harness that picks its own", () => {
    const picks = { kind: "harness-picks", why: "w" } as const;
    // Guards: a list no harness got is never compared with what it started with.
    expect(askedStart({ tools: ["Read"] }, { tools: picks })).toEqual(
      NOTHING_ASKED,
    );
    expect(onFake().defaults.tools).toBe(TAKES_TOOLS);
  });
});

describe("the permission mode a run started in", () => {
  const byHarness = {
    permissionMode: "ask",
    permissionModeBy: "harness",
  } as const;
  const why = (request: Parameters<typeof askedStart>[0], got: string) =>
    startLoss(
      {
        experimental_startedWith: {
          state: "reported",
          value: { permissionMode: got },
        },
      },
      askedStart(request, TAKES_ALL),
    )?.why;

  it("loses the run when it differs, also when nobody named one, and says what to state", () => {
    // Guards (P1, #1402): a project's own mode silently changed what an eval measured.
    expect(why(byHarness, "look")).toContain("State permissionMode");
    expect(
      why({ permissionMode: "look", permissionModeBy: "settings" }, "ask"),
    ).toContain("State permissionMode");
  });

  it("loses a run whose named mode the harness did not honour, without telling its author to name it", () => {
    const said = why({ permissionMode: "look" }, "ask");
    // Guards: the fix named is one the author has not already done.
    expect(said).toBeDefined();
    expect(said).not.toContain("State permissionMode");
  });

  it("passes on the same mode, one reported under another name, and one not printed", () => {
    // Guards: silent on correct.
    expect(why(byHarness, "ask")).toBeUndefined();
    expect(why({ permissionMode: "same" }, "ask")).toBeUndefined();
    expect(lossOf({ permissionMode: "look" }, {})).toBeUndefined();
  });
});
