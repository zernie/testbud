/**
 * An author's request with its harness value opened (`./planned-request.ts`):
 * an option reaches the run, or it is refused by name.
 */
import { describe, expect, it } from "vitest";

import type { TestableAdapter } from "../harness-test-spec.js";
import { harnessOf } from "../harness-value.js";
import { fakeHarness } from "./fake-run.test-support.js";
import { opened } from "./planned-request.js";

/** A harness whose value takes options no eval hands to a run. */
const wide = harnessOf<{
  readonly userSettings?: Readonly<Record<string, unknown>>;
  readonly outputStyle?: string;
  readonly turbo?: boolean;
}>(
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a harness value reads its adapter's name and nothing else
  { name: "wide" } as TestableAdapter,
  {
    options: {
      userSettings: true,
      outputStyle: true,
      turbo: (value) => value === true,
    },
  },
);

describe("opened", () => {
  it("puts the harness's options beside the request's fields, with its name", () => {
    const harness = fakeHarness({ allowedTools: ["Read"], settings: { a: 1 } });
    expect(opened({ prompt: "p", harness }, {})).toEqual({
      prompt: "p",
      harnessName: "fake",
      allowedTools: ["Read"],
      settings: { a: 1 },
    });
  });

  it("leaves a request that names no harness as it is", () => {
    expect(opened({ prompt: "p", model: "m" }, {})).toEqual({
      prompt: "p",
      model: "m",
    });
  });

  it.each([
    ["userSettings", wide({ userSettings: { a: 1 } }), /put them in settings/],
    ["outputStyle", wide({ outputStyle: "s" }), /experimental_outputStyleArms/],
    ["an adapter's own", wide({ turbo: true }), /turbo.*remove it/],
  ])("refuses %s option, with what to do instead", (_what, harness, why) => {
    const at = opened({ prompt: "p", harness }, {});
    // Guards (P0): an option no run gets is never dropped without a word.
    expect("why" in at && at.why).toMatch(why);
  });

  it("refuses tools without allowedTools", () => {
    const alone = opened(
      { prompt: "p", harness: fakeHarness({ tools: ["Read"] }) },
      {},
    );
    // Guards (P1): a run limited to tools none of which is approved is a run that can do nothing.
    expect("why" in alone && alone.why).toMatch(/without allowedTools/);
    const both = fakeHarness({ tools: ["Read"], allowedTools: [] });
    expect("why" in opened({ prompt: "p", harness: both }, {})).toBe(false);
  });
});
