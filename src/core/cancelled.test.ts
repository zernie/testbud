/** The guard between a cancelled run and its scorer (`./cancelled.ts`). */
import { expect, it } from "vitest";

import { refuseCancelled } from "./cancelled.js";

it("refuseCancelled throws only for a run whose signal fired (#527)", () => {
  // Guards: a fired signal is refused; an unfired or absent one passes.
  expect(() => {
    refuseCancelled(AbortSignal.abort());
  }).toThrow(/trial cancelled/);
  expect(() => {
    refuseCancelled(new AbortController().signal);
  }).not.toThrow();
  expect(() => {
    refuseCancelled(undefined);
  }).not.toThrow();
});
