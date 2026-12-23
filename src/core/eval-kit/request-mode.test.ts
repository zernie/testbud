/**
 * The permission mode a request resolves to, who chose it, and the modes that
 * are refused before any run. The words are a made-up harness's.
 */
import { describe, expect, it } from "vitest";

import { UNDECLARED_RUN_DEFAULTS } from "../live-driver.js";
import { FAKE_MODES, onFake } from "./fake-run.test-support.js";
import { resolveRequest } from "./resolve.js";
import type { RunRequest } from "./run.js";

type Asked = Pick<RunRequest, "permissionMode" | "settings">;

const settingsSaying = (mode: unknown): Asked => ({
  settings: { rights: { mode } },
});

const resolved = (request: Asked, def: { permissionMode?: string } = {}) =>
  resolveRequest({ prompt: "p", ...request }, def, onFake());

const whyOf = (request: Asked, def?: { permissionMode?: string }) => {
  const r = resolved(request, def);
  return "why" in r ? r.why : undefined;
};

describe("the mode a request resolves to", () => {
  const LOOK = { permissionMode: "look" };
  it.each([
    { who: "the request's own", request: LOOK, def: { permissionMode: "ask" } },
    { who: "the eval's", request: {}, def: LOOK },
  ])("is $who, and the harness is told it", ({ request, def }) => {
    const r = resolved(request, def);
    // Guards (#1402): the order request, eval; and a named mode is the author's.
    expect(r).toMatchObject(LOOK);
    expect(r).not.toHaveProperty("permissionModeBy");
  });

  it("is its settings' own, else the harness's default, each marked as nobody's word", () => {
    // Guards (#1402): the lock records one mode, and the harness is told none it was not asked for.
    expect(resolved(settingsSaying("look"))).toMatchObject({
      ...LOOK,
      permissionModeBy: "settings",
    });
    expect(resolved({})).toMatchObject({
      permissionMode: "ask",
      permissionModeBy: "harness",
    });
  });

  it("is none where the harness picks its own or declares nothing", () => {
    const picks = {
      ...UNDECLARED_RUN_DEFAULTS,
      permissionMode: { kind: "harness-picks", why: "w" },
    } as const;
    // Guards: a lock never claims a mode testbud did not know.
    expect(
      [UNDECLARED_RUN_DEFAULTS, picks].map(
        (defaults) =>
          "permissionMode" in
          resolveRequest({ prompt: "p" }, {}, { harness: "h", defaults }),
      ),
    ).toEqual([false, false]);
  });
});

describe("a mode that is refused before any run", () => {
  it.each([
    ["a word the harness does not know", { permissionMode: "bogus" }],
    ["an object member's name", { permissionMode: "constructor" }],
    ["an unknown word in the settings", settingsSaying("bogus")],
    ["a setting that is no word", settingsSaying(1)],
  ])("is %s", (_what, request) => {
    // Guards (P1, #1402): the harness starts such a run in another mode and says nothing.
    expect(whyOf(request)).toContain(Object.keys(FAKE_MODES.reportedAs)[0]);
  });

  it("is one beside other settings, whether the request or the eval names it", () => {
    const two = [
      whyOf({ permissionMode: "ask", ...settingsSaying("look") }),
      whyOf(settingsSaying("look"), { permissionMode: "ask" }),
    ];
    // Guards (P1, #1402): one of two modes was silently dropped; the refusal names both places.
    for (const why of two) {
      expect(why).toContain("permissionMode");
      expect(why).toContain("settings.rights.mode");
    }
  });

  it("is not two words for one mode, nor settings that name none", () => {
    // Guards: silent on correct.
    expect(
      whyOf({ permissionMode: "ask", ...settingsSaying("same") }),
    ).toBeUndefined();
    expect(whyOf({ settings: { rights: "all" } })).toBeUndefined();
    expect(whyOf({ settings: {} })).toBeUndefined();
  });
});
