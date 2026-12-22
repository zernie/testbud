/** The lines a run prints about its sandbox (`./sandbox-texts.ts`). */
import { expect, it } from "vitest";

import type { Confinement } from "./confinement.js";
import {
  evalSandboxLine,
  EXTERNAL_UNCONFIRMED_LINE,
  sandboxLines,
} from "./sandbox-texts.js";

type Confined = Extract<Confinement, { readonly kind: "confined" }>;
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

it("a confined run names the hosts it may reach, and says none when there are none", () => {
  const line = (network: Confined["network"]) =>
    evalSandboxLine({
      kind: "confined",
      profile: "isolated",
      env: "built",
      writable: { kind: "scratch-only", startDir: "/s" },
      network,
      processes: "contained",
    });
  // Guards: the report shows every host a run could send data to.
  expect(
    line({ kind: "allow", hosts: ["api.example.test", "b.test"] }),
  ).toMatch(/srt.*egress allowed: api\.example\.test, b\.test$/);
  // Guards: no egress and an empty allowlist both read "none", never blank.
  expect(line({ kind: "none" })).toMatch(/egress allowed: none$/);
  expect(line({ kind: "allow", hosts: [] })).toMatch(/egress allowed: none$/);
});
