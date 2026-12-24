/**
 * `assertHarness`, the conformance check of the function a user calls to choose
 * a harness, for an
 * adapter testbud does not ship, built from the ports of each registered one:
 * a right function holds, and each way of getting it wrong that `harnessOf`
 * cannot see is named. The built-in functions go through the same kit in
 * `src/adapters/<harness>/harness.test.ts`.
 */
import { expect, it } from "vitest";
import { omit } from "remeda";

import type { HarnessAdapter } from "./core/adapter.js";
import type { TestableAdapter } from "./core/harness-test-spec.js";
import {
  harnessOf,
  type Harness,
  type HarnessOptionReaders,
  type SharedHarnessOptions,
} from "./core/harness-value.js";
import { assertHarness, conformance } from "./entries/harness/kit.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

/** `adapter`'s ports as another vendor's adapter, `acme`, which can neither limit tools nor read a style. */
function vendored(adapter: HarnessAdapter) {
  if (!adapter.harnessTesting || !adapter.shellHooks)
    throw new Error(`${adapter.name} has no test tier: mark it notYet`);
  const name = "acme";
  return {
    ...adapter,
    name,
    dialect: { ...adapter.dialect, name },
    layout: { ...omit(adapter.layout, ["outputStyles"]), name },
    runtime: { ...adapter.runtime, name },
    modelMock: { ...adapter.modelMock, name },
    hookProtocol: { ...adapter.hookProtocol, name },
    harnessTest: { ...adapter.harnessTest, toolSelection: false },
  };
}

const TOOLS: HarnessOptionReaders<Pick<SharedHarnessOptions, "tools">> = {
  tools: { name: /^\w+$/, why: "a word", reportedAs: {} },
};

/** Checks `harness`, as an adapter's own test does. */
const checking =
  (adapter: TestableAdapter, harness: () => Harness): (() => void) =>
  () => {
    assertHarness(adapter, harness);
  };

sharedSuite("a third party's own function conforms", (shipped) => {
  const adapter = vendored(shipped);

  it("with options and with none", () => {
    const acme = harnessOf<Pick<SharedHarnessOptions, "settings">>(adapter, {
      options: { settings: true },
    });
    expect(checking(adapter, acme)).not.toThrow();
    expect(checking(adapter, harnessOf(adapter))).not.toThrow();
    // Guards: the invented adapter is a whole one, so the cases below are about the function.
    expect(conformance.run(adapter).failures).toEqual([]);
  });

  it("when it says why its tools reach no scripted test", () => {
    // Guards: silent on correct, beside the refusal of the same offer below.
    const acme = harnessOf(adapter, {
      options: TOOLS,
      refuse: ({ tools }, { level }) =>
        level === "test" && tools !== undefined
          ? "tools are for evals"
          : undefined,
    });
    expect(checking(adapter, acme)).not.toThrow();
  });
});

sharedSuite(
  "a third party's own function that is wrong is named",
  (shipped) => {
    const adapter = vendored(shipped);

    it("when it runs on another adapter", () => {
      const other = harnessOf({ ...adapter, name: "other" });
      expect(checking(adapter, other)).toThrow(
        'it runs on "other", and the adapter is "acme"',
      );
    });

    it("when it gives back something written by hand", () => {
      const byHand: unknown = () => ({ name: "acme" });
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- an adapter in JavaScript has no types
      expect(checking(adapter, byHand as () => Harness)).toThrow(
        "must be made by an adapter's own function",
      );
    });

    it("when it drops the options it is given, or adds its own", () => {
      const inner = harnessOf<Pick<SharedHarnessOptions, "settings">>(adapter, {
        options: { settings: true },
      });
      // Guards: a wrapper that lets a misspelled option pass in silence.
      const wrapped = (): Harness => inner({ settings: { quiet: true } });
      expect(checking(adapter, wrapped)).toThrow(
        /it sets settings when [^\n]*\n {2}- it ignores the option [^\n]*$/,
      );
    });

    it("when it offers what the adapter says it cannot do", () => {
      const offers = harnessOf<
        Pick<SharedHarnessOptions, "tools" | "outputStyle">
      >(adapter, { options: { ...TOOLS, outputStyle: true } });
      expect(checking(adapter, offers)).toThrow(
        /harnessTest\.toolSelection is false[^\n]*\n[^\n]*the layout has no outputStyles[^\n]*$/,
      );
    });
  },
);
