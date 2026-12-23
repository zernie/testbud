/** Whether an eval's `env.home` reaches the agent, or the eval is refused. */
import { expect, it } from "vitest";
import { homeRefusal } from "./run-home.js";

const HOMED = {
  kind: "local",
  inherit: "none",
  home: { kind: "files", files: { ".gitconfig": "" } },
} as const;

it("lets a home through where the harness reads it, and an eval that declares none anywhere", () => {
  // Guards: silent on correct, before any refusal below.
  expect(
    homeRefusal(HOMED, {
      harness: "h",
      defaults: { experimental_home: { kind: "seeded" } },
    }),
  ).toBeUndefined();
  expect(homeRefusal({ kind: "local" }, { harness: "h" })).toBeUndefined();
  expect(homeRefusal(undefined, { harness: "h" })).toBeUndefined();
});

it("refuses a home the harness would never read, with the harness's reason", () => {
  // Guards (P1): files nobody reads would be measured as if they were there.
  expect(
    homeRefusal(HOMED, {
      harness: "h",
      defaults: { experimental_home: { kind: "refused", why: "its own home" } },
    }),
  ).toContain("its own home");
});

it("refuses a home where the adapter does not say (fail closed)", () => {
  // Guards (P1): an adapter written before the field existed runs no such eval.
  expect(homeRefusal(HOMED, { harness: "h", defaults: {} })).toBeDefined();
  expect(homeRefusal(HOMED, { harness: "h" })).toBeDefined();
});
