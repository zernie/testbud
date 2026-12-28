/**
 * A request is resolved once, in one order: the request, the eval's `model`,
 * the harness's model for a battery, its default. A harness that picks
 * its own model fills none and refuses one the eval names.
 */
import { describe, expect, it } from "vitest";
import type { RunDefaults } from "../live-driver.js";
import { asBattery } from "./battery.js";
import { fakeHarness, onFake, TAKES_TOOLS } from "./fake-run.test-support.js";
import type { RunRequest } from "./run.js";
import { evalModel, resolvePlanned, resolveRequest } from "./resolve.js";

const PASSED: RunDefaults = {
  model: { kind: "passed", model: "harness-default", batteryModel: "b" },
  tools: TAKES_TOOLS,
  allowedTools: { kind: "passed", tools: ["T"] },
  settings: { kind: "passed" },
  effort: { kind: "passed" },
  timeoutMs: 10,
};

const PICKS: RunDefaults = {
  model: { kind: "harness-picks", why: "its config names one" },
  tools: { kind: "harness-picks", why: "its config names the tools" },
  allowedTools: { kind: "harness-picks", why: "it approves every call" },
  settings: { kind: "harness-picks", why: "it reads its own config" },
  timeoutMs: 20,
};

/** A kind from a later release: no value holds it, so the test forges one. */
// eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the arm's whole point is that the type refuses this value.
const LATER: never = { kind: "~future" } as never;

const resolved = (
  request: Parameters<typeof resolvePlanned>[0],
  def: Parameters<typeof resolvePlanned>[1],
  defaults: RunDefaults = PASSED,
) =>
  resolvePlanned(request, def, {
    harness: "h",
    defaults,
    hookSwitches: ({ hooksOff }) =>
      typeof hooksOff === "boolean"
        ? [{ reach: "all", off: hooksOff, key: "hooksOff" }]
        : [],
  });

describe("resolveRequest", () => {
  it.each([
    {
      who: "the request's",
      req: { model: "r" },
      def: asBattery({ model: "m" }),
      model: "r",
    },
    {
      who: "the eval's",
      req: {},
      def: asBattery({ model: "m" }),
      model: "m",
    },
    { who: "a battery's", req: {}, def: asBattery({}), model: "b" },
    { who: "the harness's", req: {}, def: {}, model: "harness-default" },
  ])("runs on $who model when it is the first named", ({ req, def, model }) => {
    // Guards: the precedence request > eval > the adapter's battery model > its default.
    expect(resolved({ prompt: "p", ...req }, def)).toMatchObject({ model });
  });

  it("fills allowedTools, timeout and effort, and keeps what the request names", () => {
    // Guards: the lock hashes what the run gets, not the gaps the task left.
    expect(resolved({ prompt: "p" }, { effort: "high" })).toMatchObject({
      allowedTools: ["T"],
      timeoutMs: 10,
      effort: "high",
    });
    expect(
      resolved({ prompt: "p", allowedTools: [], timeoutMs: 5, effort: 1 }, {}),
    ).toMatchObject({ allowedTools: [], timeoutMs: 5, effort: 1 });
  });

  it("fills no model where the harness picks its own, and ignores a battery's", () => {
    const r = resolved({ prompt: "p" }, asBattery({}), PICKS);
    // Guards: a lock on such a harness never claims a model the run did not use.
    expect("model" in r).toBe(false);
    expect(r).toMatchObject({ timeoutMs: 20 });
  });

  it.each([
    ["the eval", {}, { model: "m" }],
    ["the request", { model: "r" }, {}],
  ])(
    "refuses a model %s names where the harness picks its own",
    (_who, req, def) => {
      const r = resolved({ prompt: "p", ...req }, def, PICKS);
      // Guards: a model name that would change nothing is refused, not ignored.
      expect("why" in r && r.why).toMatch(/its config names one/);
    },
  );
});

describe("a request that names its harness", () => {
  it("resolves with the harness's options beside its own fields", () => {
    const harness = fakeHarness({ allowedTools: ["Read"], settings: { a: 1 } });
    // Guards: an option lost between the value and the run.
    expect(
      resolveRequest({ prompt: "p", harness }, {}, onFake()),
    ).toMatchObject({
      harnessName: "fake",
      allowedTools: ["Read"],
      settings: { a: 1 },
      model: "fake-model",
    });
  });
});

describe("resolveRequest on a harness that picks", () => {
  it.each([
    ["tools", { tools: [] }, /^tools \[\]: .*its config names the tools/],
    [
      "allowedTools",
      { allowedTools: [] },
      /^allowedTools \[\]: .*it approves every call/,
    ],
    ["settings", { settings: { a: 1 } }, /^settings .*reads its own config/],
  ])(
    "refuses %s a request names where the harness picks its own",
    (_field, req, why) => {
      const r = resolved({ prompt: "p", ...req }, {}, PICKS);
      // Guards: an empty tool list on a harness with no per-run list passed silently and the lock recorded it.
      expect("why" in r && r.why).toMatch(why);
    },
  );

  it("fills no tools where the harness picks them, so the lock records none", () => {
    const r = resolved({ prompt: "p" }, {}, PICKS);
    // Guards: a lock on such a harness never claims a tool list the run did not get.
    expect("tools" in r || "allowedTools" in r).toBe(false);
  });

  it("keeps settings where the harness takes them", () => {
    // Guards: a harness that passes settings is not refused them.
    expect(resolved({ prompt: "p", settings: { a: 1 } }, {})).toMatchObject({
      settings: { a: 1 },
    });
  });

  it("throws on a defaults kind from a later release", () => {
    // Guards: an unknown kind is never read as one of today's.
    expect(() =>
      resolved({ prompt: "p" }, {}, { ...PASSED, allowedTools: LATER }),
    ).toThrow(/later release/);
    expect(() => evalModel({}, { ...PASSED, model: LATER })).toThrow(
      /later release/,
    );
  });
});

describe("evalModel", () => {
  it("is the eval's own model, else its battery's, else the harness's; none where the harness picks", () => {
    // Guards: the lock key names the model the eval runs on.
    expect(evalModel(asBattery({ model: "m" }), PASSED)).toBe("m");
    expect(evalModel(asBattery({}), PASSED)).toBe("b");
    expect(evalModel({}, PASSED)).toBe("harness-default");
    expect(evalModel({ model: "m" }, PICKS)).toBeUndefined();
  });

  it("is the harness's own where it names none for a battery, and none where it names none at all", () => {
    const model = { kind: "passed", model: "x" } as const;
    // Guards: an adapter that says nothing of batteries still names what they run on.
    expect(evalModel(asBattery({}), { ...PASSED, model })).toBe("x");
    const silent = { ...PASSED, model: { kind: "passed" } } as const;
    // Guards: a harness that takes a model and has no default is told none, and the lock says none.
    expect(evalModel({}, silent)).toBeUndefined();
    expect(resolved({ prompt: "p" }, {}, silent)).not.toHaveProperty("model");
  });
});

const PUSH = [{ tool: "Bash", when: { command: /git push/ } }] as const;
const HOOKED: RunDefaults = {
  ...PASSED,
  experimental_interceptTools: {
    kind: "settings-hook",
    event: "Before",
    hooksOn: { hooksOff: false },
  },
};
const refused = (r: ReturnType<typeof resolved>): boolean => "why" in r;

describe("interceptTools resolves only where a call can be denied", () => {
  it("resolves where the harness writes a deny hook, and keeps the list", () => {
    // Guards: a harness that can deny is not refused, and the list reaches the run.
    expect(
      resolved({ prompt: "p", interceptTools: PUSH }, {}, HOOKED),
    ).toMatchObject({ interceptTools: PUSH });
  });

  it("refuses on a harness whose adapter declares nothing about intercepts (fail closed)", () => {
    // Guards (P1): an adapter that says nothing ran the "intercepted" tool for real.
    expect(refused(resolved({ prompt: "p", interceptTools: PUSH }, {}))).toBe(
      true,
    );
  });

  it("refuses with the harness's own reason where it declares it cannot", () => {
    const refusing: RunDefaults = {
      ...PASSED,
      experimental_interceptTools: { kind: "refused", why: "no hook runs" },
    };
    const r = resolved({ prompt: "p", interceptTools: PUSH }, {}, refusing);
    // Guards: a harness that cannot deny names why, before any run.
    expect("why" in r ? r.why : "").toContain("no hook runs");
  });

  it("refuses a settings hook on a harness that takes no settings", () => {
    const noSettings: RunDefaults = { ...HOOKED, settings: PICKS.settings };
    // Guards (P1): a hook in settings the harness never reads denies nothing.
    expect(
      refused(resolved({ prompt: "p", interceptTools: PUSH }, {}, noSettings)),
    ).toBe(true);
  });
});

it("interceptTools is refused where nobody says what switches hooks off", () => {
  // Guards: a deny hook that a setting nobody modelled stops denies nothing.
  const on = { harness: "h", defaults: HOOKED };
  expect(
    refused(resolvePlanned({ prompt: "p", interceptTools: PUSH }, {}, on)),
  ).toBe(true);
});

describe("interceptTools beside settings that turn every hook off", () => {
  it("is refused, and only then", () => {
    const off = {
      prompt: "p",
      interceptTools: PUSH,
      settings: { hooksOff: true },
    };
    // Guards (P1): `disableAllHooks` beside interceptTools let every intercepted tool run.
    expect(refused(resolved(off, {}, HOOKED))).toBe(true);
    // Guards: the same key set to false, or no intercept at all, is not refused.
    expect(
      refused(resolved({ ...off, settings: { hooksOff: false } }, {}, HOOKED)),
    ).toBe(false);
    expect(
      refused(
        resolved({ prompt: "p", settings: { hooksOff: true } }, {}, HOOKED),
      ),
    ).toBe(false);
  });
});

const GH: RunRequest["experimental_stubs"] = [
  { name: "gh", rules: [{ argv: ["pr"], reply: { kind: "always" } }] },
];

describe("experimental_stubs resolves only where the run's PATH reaches its commands", () => {
  it("resolves where the harness puts stubs on PATH, and keeps them", () => {
    const pathStubs: RunDefaults = {
      ...PASSED,
      experimental_stubs: { kind: "path-stubs" },
    };
    // Guards: a harness that can answer a stub is not refused, and the stubs reach the run.
    expect(
      resolved({ prompt: "p", experimental_stubs: GH }, {}, pathStubs),
    ).toMatchObject({ experimental_stubs: GH });
  });

  it("refuses on a harness whose adapter declares nothing about stubs (fail closed)", () => {
    // Guards (P1): an adapter that says nothing would run the real `gh`.
    expect(refused(resolved({ prompt: "p", experimental_stubs: GH }, {}))).toBe(
      true,
    );
  });

  it("refuses with the harness's own reason where it declares it cannot", () => {
    const refusing: RunDefaults = {
      ...PASSED,
      experimental_stubs: { kind: "refused", why: "its shell ignores PATH" },
    };
    const r = resolved({ prompt: "p", experimental_stubs: GH }, {}, refusing);
    // Guards: a harness that cannot answer a stub names why, before any run.
    expect("why" in r ? r.why : "").toContain("its shell ignores PATH");
  });

  it("does not refuse a request without stubs on such a harness", () => {
    // Guards: the refusal is about the field, not about the harness.
    expect(refused(resolved({ prompt: "p" }, {}))).toBe(false);
  });
});

const COPY: RunRequest = { prompt: "p", experimental_workspace: { dir: "." } };

describe("experimental_workspace resolves only where the agent starts in the run's dir", () => {
  it("resolves where the harness starts its agent in the copy, and keeps it", () => {
    const inCwd: RunDefaults = {
      ...PASSED,
      experimental_workspace: { kind: "in-cwd", laidPaths: [] },
    };
    // Guards: a harness that starts in the copy is not refused, and the workspace reaches the run.
    expect(resolved(COPY, {}, inCwd)).toMatchObject({
      experimental_workspace: { dir: "." },
    });
  });

  it("refuses on a harness whose adapter declares nothing about it (fail closed)", () => {
    // Guards (P1): an adapter that says nothing may start its agent elsewhere.
    expect(refused(resolved(COPY, {}))).toBe(true);
  });

  it("refuses with the harness's own reason where it declares it cannot", () => {
    const refusing: RunDefaults = {
      ...PASSED,
      experimental_workspace: { kind: "refused", why: "it ignores cwd" },
    };
    const r = resolved(COPY, {}, refusing);
    // Guards: a harness that cannot names why, before any run.
    expect("why" in r ? r.why : "").toContain("it ignores cwd");
  });
});

it("evalModel passes only a named model where testbud has no default for the harness", () => {
  const named: RunDefaults = {
    ...PASSED,
    model: { kind: "named-only", why: "its config names one" },
  };
  // Guards: the eval's model reaches the run; a battery's, another harness's word, does not.
  expect(evalModel(asBattery({ model: "m" }), named)).toBe("m");
  expect(evalModel(asBattery({}), named)).toBeUndefined();
});
