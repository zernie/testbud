/**
 * `probePlan` plans a measurement with the runtime of the harness whose agent
 * runs, never a fixed one.
 */
import { expect, it } from "vitest";

import type { ContainerImageDeclaration } from "./core/runtime.js";
import { probePlan, type ProbeRuntime } from "./eval-probe-place.js";

const IMAGE: ContainerImageDeclaration = {
  recipe: () => undefined,
  egressProbe: () => undefined,
  authEnv: ["KEYED_TOKEN"],
  authCure: "keyed login",
};

const NO_LOGIN: ProbeRuntime = { name: "plain", agentBinary: "plain" };
const WITH_LOGIN: ProbeRuntime = {
  name: "keyed",
  agentBinary: "keyed",
  containerImage: IMAGE,
};

it("probePlan: each harness is planned with its own login facts", () => {
  const plain = probePlan({}, "test", NO_LOGIN).plan;
  const keyed = probePlan({}, "test", WITH_LOGIN).plan;
  // Guards (P1): a harness that declares no login is never checked against another's.
  expect(plain.kind === "host" && plain.scrubbedAuth).toBeUndefined();
  // Guards: foreign work passes — the runtime that declares a login gets its own check.
  expect(keyed.kind === "host" && keyed.scrubbedAuth?.auth).toBe(IMAGE);
});
