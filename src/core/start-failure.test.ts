/**
 * `StartFailure` (`./start-failure.ts`): a runner's throw that names why the
 * run never reached the model keeps its message for a caller that reads only
 * an `Error`, and hands the eval its cause; any other throw names none.
 */
import { expect, it } from "vitest";

import {
  experimental_setupFailure,
  StartFailure,
  startLossOf,
} from "./start-failure.js";

it("a start failure is an Error with its message, and names its cause", () => {
  const e = new StartFailure("no binary", {
    kind: "not-started",
    code: "ENOENT",
  });
  // Guards (back-compat): the older loop and a caller see the same Error.
  expect(e).toBeInstanceOf(Error);
  expect(e.message).toBe("no binary");
  expect(startLossOf(e)).toEqual({ kind: "not-started", code: "ENOENT" });
});

it("the kit's factory throws a setup failure", () => {
  const e = experimental_setupFailure("effort is not supported");
  // Guards: an adapter outside core reaches the same typed cause.
  expect(e.message).toBe("effort is not supported");
  expect(startLossOf(e)).toEqual({ kind: "setup-failed" });
});

it("any other throw names no cause", () => {
  expect(startLossOf(new Error("boom"))).toBeUndefined();
  expect(startLossOf("boom")).toBeUndefined();
});
