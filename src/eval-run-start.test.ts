/**
 * What a run testbud starts by itself tells the harness of its tools: resolved
 * on what each adapter declares, never one harness's list on another.
 */
import { expect, it } from "vitest";

import type { HarnessAdapter } from "./core/adapter.js";
import { TAKES_ALL } from "./core/eval-kit/fake-run.test-support.js";
import { NOTHING_ASKED } from "./core/started-with.js";
import { nothingApproved, runStart, startTarget } from "./eval-run-start.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

/** The target of `adapter`'s own live driver. */
async function targetOf(adapter: HarnessAdapter) {
  if (!adapter.harnessTesting) throw new Error("not a live adapter");
  return startTarget(await adapter.liveDriver());
}

const cases = (adapter: HarnessAdapter): void => {
  it("approves what the harness declares, and nothing where it takes no list", async () => {
    const on = await targetOf(adapter);
    const by = on.defaults.allowedTools;
    const said = by?.kind === "passed" ? { allowedTools: by.tools } : {};
    // Guards (#1401): a trigger run told a harness that picks its tools a list of another's.
    expect(runStart(on).args).toEqual(said);
    const { permissionMode: modes } = on.defaults;
    // Guards (#1402): a run testbud starts itself is held to the harness's default mode, as an eval's is.
    expect(runStart(on).asked).toEqual(
      modes?.kind === "passed"
        ? { permissionMode: { mode: modes.default, by: "harness" } }
        : NOTHING_ASKED,
    );
  });

  it("approves nothing for a run that needs no tool, without refusing it", async () => {
    const on = await targetOf(adapter);
    const passed = on.defaults.allowedTools?.kind === "passed";
    // Guards: the draft's empty list reaches a harness that takes one, and never fails one that does not.
    expect(nothingApproved(on).args).toEqual(
      passed ? { allowedTools: [] } : {},
    );
  });

  it("refuses a list the harness would drop, or passes the one named", async () => {
    const on = await targetOf(adapter);
    const named = (): unknown => runStart(on, ["Read"]).args;
    if (on.defaults.allowedTools?.kind === "passed")
      expect(named()).toEqual({ allowedTools: ["Read"] });
    // Guards: a list named for a harness that takes none is refused, as an eval's is.
    else expect(named).toThrow(/allowedTools/);
  });
};

sharedSuite("how a run testbud starts by itself is told its tools", cases);

it("names the harness a driver with no name runs", () => {
  const evalDriver = {
    runner: () => Promise.resolve({ code: 0, stdout: "" }),
    parse: () => {
      throw new Error("never parsed");
    },
  };
  // Guards: a driver injected without a name still resolves, on what it declares.
  expect(startTarget({ evalDriver, runDefaults: TAKES_ALL }).defaults).toEqual(
    TAKES_ALL,
  );
});
