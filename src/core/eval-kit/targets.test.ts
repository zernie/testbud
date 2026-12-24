/**
 * What an eval may declare as `targets` (`./targets.ts`), and what may not
 * stand beside them. Every refusal is one line that says what to write, since a
 * JavaScript author has no type error to read.
 */
import { describe, expect, it } from "vitest";
import { parseDef, type EvalDef } from "./def.js";
import { runKitEval } from "./engine.js";
import {
  fakeHarness,
  fakeIo,
  fakeRun,
  onFake,
  TAKES_ALL,
} from "./fake-run.test-support.js";
import type { RunPort } from "./execute.js";
import type { NamedTarget } from "./targets.js";
import { plan } from "./plan.js";
import { defOn } from "./targets.js";

const harness = fakeHarness();

const def = (patch: object = {}) => ({
  cases: () => [{ n: 1 }],
  trials: 1,
  task: () => ({ prompt: "x" }),
  score: () => 1,
  report: () => ({}),
  ...patch,
});

/** Why `d` is refused, or undefined when it is taken. */
const whyOf = (d: unknown): string | undefined => {
  try {
    parseDef(d);
    return undefined;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};

describe("what targets may be", () => {
  it.each([
    ["a list", [{ harness }], /targets must be an object of targets by name/u],
    ["a string", "claude", /targets must be an object of targets by name/u],
    ["a harness itself", harness, /targets must be an object/u],
    ["nothing", {}, /targets is empty: name at least one/u],
    ["no harness", { a: { model: "m" } }, /targets\.a .*names its harness/u],
    ["a bare harness", { a: harness }, /write \{ harness: … \} around it/u],
    ["a harness's name", { a: { harness: "fake" } }, /targets\.a.*harness/u],
    ["a field it has not", { a: { harness, tools: [] } }, /targets\.a.*tools/u],
    ["a dotted name", { "a.b": { harness } }, /target name "a\.b"/u],
    ["the name default", { default: { harness } }, /"default"/u],
    [
      "two names one disk keeps as one",
      { a: { harness }, A: { harness } },
      /differ only in case/u,
    ],
  ])("%s is refused, in one line", (_what, targets, why) => {
    const said = whyOf(def({ targets }));
    // Guards: the file runs nothing, and says what to write instead.
    expect(said).toMatch(why);
    expect(said).not.toContain("\n");
  });

  it.each(["model", "effort"])(
    "the eval's own %s beside targets is refused, not overridden",
    (field) => {
      const targets = { a: { harness } };
      expect(whyOf(def({ targets, [field]: "x" }))).toMatch(
        new RegExp(`^definition: ${field}: .*in each target`, "u"),
      );
    },
  );

  it("one target, or several on one harness, is an eval like any other", () => {
    const targets = {
      low: { harness, effort: "low" },
      high: { harness, effort: "high", model: undefined },
    };
    expect(whyOf(def({ targets }))).toBeUndefined();
  });
});

describe("a definition on one target", () => {
  it("takes the target's model, effort and sandbox, and keeps the rest", () => {
    const brand = Symbol("brand");
    const sandbox = { dangerouslyUnsandboxed: "the eval's own" };
    const own = { ...def(), sandbox, [brand]: true, targets: {} };
    const on = defOn(own, { harness, model: "m", effort: 3 });
    expect(on).toMatchObject({ model: "m", effort: 3, sandbox });
    // Guards: a brand under a symbol survives, or the run would refuse the definition.
    expect(Object.getOwnPropertySymbols(on)).toEqual([brand]);
    expect(on).not.toHaveProperty("targets");
    const mine = { dangerouslyUnsandboxed: "a test" };
    expect(defOn(own, { harness, sandbox: mine }).sandbox).toBe(mine);
  });
});

const named: NamedTarget = {
  name: "a",
  harness: fakeHarness({ allowedTools: ["FakeTool"] }),
};

const planned = (task: () => object) =>
  plan<unknown, unknown, unknown>(
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- a JavaScript author's task, which the plan must refuse itself
    def({ task }) as EvalDef<unknown, unknown, unknown>,
    fakeIo(),
    onFake({ named }),
  );

describe("a plan made for a target", () => {
  it.each([
    ["harness", { harness }],
    ["model", { model: "m" }],
    ["effort", { effort: "low" }],
  ])("refuses a request that sets %s, naming the target", (field, more) => {
    // Guards (P0): a run on another agent or model than the target says would be reported as the target's.
    const p = planned(() => ({ prompt: "x", ...more }));
    expect("why" in p ? p.why : "").toMatch(
      new RegExp(`case 0 sets ${field} .*target "a"`, "u"),
    );
  });

  it("opens each request with the target's harness, its options included", () => {
    const p = planned(() => ({ prompt: "x" }));
    // Guards (P1): options written in codex({ … }) are never silently dropped.
    expect(p).toMatchObject({
      plan: { requests: [{ allowedTools: ["FakeTool"] }] },
    });
  });
});

describe("the gate a target waits at", () => {
  const port = (runs: string[]): RunPort => ({
    harness: "fake",
    defaults: TAKES_ALL,
    installsStubs: true,
    begin: () => {
      runs.push("begin");
      return Promise.resolve();
    },
    run: (_request, use) => {
      runs.push("run");
      return use(fakeRun("ok"));
    },
  });

  it("is asked once the port is ready, and its refusal starts no run", async () => {
    const steps: string[] = [];
    const gate = () => {
      steps.push("gate");
      return Promise.resolve("another target could not run");
    };
    const o = await runKitEval(def(), {
      port: port(steps),
      io: fakeIo(),
      gate,
    });
    expect(o).toEqual({ kind: "refused", why: "another target could not run" });
    // Guards (P0): the place is readied first, so its refusal reaches the others too.
    expect(steps).toEqual(["begin", "gate"]);
  });

  it("a definition that still has targets is refused here, never run once", async () => {
    const steps: string[] = [];
    const o = await runKitEval(def({ targets: { a: { harness } } }), {
      port: port(steps),
      io: fakeIo(),
    });
    expect(o.kind).toBe("refused");
    expect(steps).not.toContain("run");
  });
});
