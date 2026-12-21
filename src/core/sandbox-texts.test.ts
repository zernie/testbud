/** The lines a run prints about its sandbox (`./sandbox-texts.ts`). */
import { expect, it } from "vitest";

import type { Confinement } from "./confinement.js";
import {
  evalSandboxLine,
  EXTERNAL_UNCONFIRMED_LINE,
  sandboxLines,
} from "./sandbox-texts.js";

type Unconfined = Extract<Confinement, { readonly kind: "unconfined" }>;
const unconfined = (why: Unconfined["why"]): Unconfined => ({
  kind: "unconfined",
  why,
});

it("an unconfined run says why, whatever the reason", () => {
  // Guards: a run without a sandbox never prints a line that hides it.
  expect(
    evalSandboxLine(
      unconfined({
        kind: "unavailable",
        missing: [{ kind: "packages", names: ["bwrap"] }],
      }),
    ),
  ).toMatch(/^sandbox: none \(.*bubblewrap/);
  expect(
    evalSandboxLine(
      unconfined({ kind: "model-hosts-unknown", why: "no host is named" }),
    ),
  ).toBe("sandbox: none (no host is named)");
});

it("an external sandbox nothing here confirms gets a second line saying so", () => {
  const external = (confirmed: boolean) =>
    sandboxLines(unconfined({ kind: "external", reason: "a VM", confirmed }));
  expect(external(false)).toContain(EXTERNAL_UNCONFIRMED_LINE);
  // Guards: a confirmed one is not doubted.
  expect(external(true)).not.toContain(EXTERNAL_UNCONFIRMED_LINE);
});
