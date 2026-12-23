/**
 * The plan refuses before any run spends: a task result that is not a
 * RunRequest, a case the engine cannot copy, and a skill the scorer checks
 * that no planned plugin loads.
 */
import { describe, expect, it } from "vitest";
import { cannotTell } from "./cannot-tell.js";
import { aggregator, scorer, type EvalDef } from "./def.js";
import { UNDECLARED_RUN_DEFAULTS } from "../live-driver.js";
import { callUntyped, fakeIo, onFake } from "./fake-run.test-support.js";
import { plan, skillRefs } from "./plan.js";

const keySchema = {
  "~standard": {
    version: 1 as const,
    vendor: "test",
    validate: (value: unknown) => ({ value }),
  },
};

const def = (
  patch: Partial<EvalDef<{ n: number }, number, object>> = {},
): EvalDef<{ n: number }, number, object> => ({
  cases: () => [{ n: 1 }, { n: 2 }],
  trials: 2,
  task: (c) => ({ prompt: `case ${String(c.n)}`, plugin: "./plug" }),
  score: () => 1,
  report: () => ({}),
  ...patch,
});

describe("plan refuses a case the lock cannot hash", () => {
  it.each([
    ["NaN", { n: 1, x: Number.NaN }, "cases[0].x"],
    ["a function", { n: 1, f: cannotTell }, "cases[0].f"],
    ["a class instance", { n: 1, at: new Date(0) }, "cases[0].at"],
    ["a nested Infinity", { n: 1, deep: [0, Infinity] }, "cases[0].deep[1]"],
    ["a Map", { n: 1, m: new Map([["k", 1]]) }, "cases[0].m"],
    ["a bigint", { n: 1, big: 1n }, "cases[0].big"],
    ["a symbol", { n: 1, s: Symbol("s") }, "cases[0].s"],
  ])("refuses a case holding %s, naming its path", (_what, bad, path) => {
    const p = callUntyped(
      plan,
      def({ cases: () => [bad] }),
      fakeIo(),
      onFake(),
    );
    const why =
      typeof p === "object" && p !== null && "why" in p ? String(p.why) : "";
    // Guards (P0): a case the lock cannot hash faithfully is refused before a run, by where it is.
    expect(why).toContain(path);
  });

  // What a case may hold, each with a value of its kind: the refusal is the
  // only place the type system leaves this said, so it must say all of it.
  const HOLDS = [
    ["strings", "s"],
    ["finite numbers", 1.5],
    ["booleans", true],
    ["null", null],
    ["regular expressions", /x/i],
    ["lists", [1, "a"]],
    ["records", { k: { v: 1 } }],
  ] as const;

  it.each(HOLDS)("plans a case holding %s", (_kind, value) => {
    const p = callUntyped(
      plan,
      def({ cases: () => [{ n: 1, value }] }),
      fakeIo(),
      onFake(),
    );
    // Guards: every kind the refusal names is one a case may really hold.
    expect(typeof p === "object" && p !== null && "plan" in p).toBe(true);
  });

  it("names every kind a case may hold when it refuses one", () => {
    const p = callUntyped(
      plan,
      def({ cases: () => [{ n: 1, at: new Date(0) }] }),
      fakeIo(),
      onFake(),
    );
    const why =
      typeof p === "object" && p !== null && "why" in p ? String(p.why) : "";
    // Guards: the refusal tells the author what to write instead, all of it.
    expect(HOLDS.filter(([kind]) => !why.includes(kind))).toEqual([]);
  });
});

describe("plan", () => {
  it("decodes one request per case and copies the cases", () => {
    const cases = [{ n: 1 }];
    const p = plan(def({ cases: () => cases }), fakeIo(), onFake());
    // Guards: the engine plans over its own copy, so the caller cannot change a case mid-run.
    expect("plan" in p && p.plan.cases).toEqual(cases);
    expect("plan" in p && p.plan.cases[0] !== cases[0]).toBe(true);
  });

  it("refuses a task result with a key a RunRequest does not have", () => {
    const typo = { prompt: "p", promt: "typo" };
    const p = plan(
      def({
        task: () => typo,
      }),
      fakeIo(),
      onFake(),
    );
    // Guards: a misspelt request key is refused before the run, not ignored by it.
    expect("why" in p).toBe(true);
  });

  it("refuses a task result with no prompt", () => {
    const r = callUntyped(
      plan,
      { ...def(), task: () => ({ plugin: "./plug" }) },
      fakeIo(),
      onFake(),
    );
    // Guards: a request with nothing to ask is refused at plan, before any run.
    expect(typeof r === "object" && r !== null && "why" in r).toBe(true);
  });

  it("refuses a case that holds a function", () => {
    const withFn = { n: 1, f: cannotTell };
    const p = plan(
      def({
        cases: () => [withFn],
      }),
      fakeIo(),
      onFake(),
    );
    // Guards: a case is data the engine can copy and encode.
    expect("why" in p).toBe(true);
  });
});

describe("plan reads what the pieces check", () => {
  it("refuses a checked skill no planned plugin loads", () => {
    const check = (id: string) =>
      scorer(
        {
          id: "t:fired",
          key: { fired: { kind: "skill", id } },
          schema: keySchema,
        },
        () => 1,
      );
    const bad = plan(
      def({ score: check("plug:gret") }),
      fakeIo(["greet"]),
      onFake(),
    );
    const good = plan(
      def({ score: check("plug:greet") }),
      fakeIo(["greet"]),
      onFake(),
    );
    // Guards: a check that can never match would read every run as "did not fire".
    expect(["why" in bad, "plan" in good]).toEqual([true, true]);
  });
});

describe("plan refuses an async cases or task by name", () => {
  it.each([
    [
      "cases",
      { cases: () => Promise.resolve([{ n: 1 }]) },
      /^cases returned a Promise: cases is synchronous; load data with a top-level await/,
    ],
    [
      "task",
      { task: () => Promise.resolve({ prompt: "p" }) },
      /^case 0: task returned a Promise: task is synchronous; load data with a top-level await/,
    ],
  ])("refuses an async %s", (_piece, patch, why) => {
    const p = callUntyped(plan, { ...def(), ...patch }, fakeIo(), onFake());
    // Guards: an async cases read as "a case is not plain data", and an async task as "not a RunRequest".
    expect(
      typeof p === "object" && p !== null && "why" in p ? String(p.why) : "",
    ).toMatch(why);
  });
});

describe("skillRefs", () => {
  it("finds skill ids at any depth of a key", () => {
    // Guards: a nested check.skill reference is checked too.
    expect(
      skillRefs({
        all: [
          { kind: "skill", id: "a:x" },
          { not: { kind: "skill", id: "a:y" } },
        ],
      }),
    ).toEqual(["a:x", "a:y"]);
  });
});

describe("plan refuses a piece the harness cannot serve", () => {
  const target = onFake({ capabilities: ["t:seen"] });
  const needs = (c: `t:${string}`) => ({ id: "t:piece", requires: [c] });

  it.each([
    ["the score", { score: scorer(needs("t:unseen"), () => 1) }],
    ["the report", { report: aggregator(needs("t:unseen"), () => ({})) }],
  ])("refuses when %s requires what the harness lacks", (_where, patch) => {
    const p = plan(def(patch), fakeIo(), target);
    // Guards (P1): a requirement the harness lacks stops the eval before a run, naming it.
    expect("why" in p && p.why).toContain("t:unseen");
  });

  it("plans a piece whose requirements the harness offers", () => {
    const p = plan(
      def({ score: scorer(needs("t:seen"), () => 1) }),
      fakeIo(),
      target,
    );
    // Guards: a met requirement is not a refusal.
    expect("plan" in p).toBe(true);
  });
});

describe("plan refuses a request that could not run as written", () => {
  const why = (request: object): string => {
    const p = callUntyped(
      plan,
      { ...def(), task: () => request },
      fakeIo(),
      onFake(),
    );
    return typeof p === "object" && p !== null && "why" in p
      ? String(p.why)
      : "";
  };

  it.each([
    ["a timeout of 0", { prompt: "p", timeoutMs: 0 }, "timeoutMs"],
    ["a negative timeout", { prompt: "p", timeoutMs: -1 }, "timeoutMs"],
    ["a blank prompt", { prompt: "  " }, "prompt"],
    [
      "a plugin beside a skills dir",
      { prompt: "p", plugin: "./a", skillsDir: "./b" },
      "plugin and skillsDir",
    ],
    [
      "stubs with no skills to stub",
      { prompt: "p", stubSkillBodies: true },
      "stubSkillBodies",
    ],
    ["an empty plugin list", { prompt: "p", plugin: [] }, "plugin"],
    [
      "a blank tool to intercept",
      { prompt: "p", interceptTools: [{ tool: " " }] },
      "interceptTools",
    ],
    [
      "an intercept whose `when` holds a record",
      { prompt: "p", interceptTools: [{ tool: "Bash", when: { a: {} } }] },
      "interceptTools",
    ],
    [
      "an intercept with an unknown key",
      { prompt: "p", interceptTools: [{ tool: "Bash", deny: "x" }] },
      "interceptTools",
    ],
  ])("refuses %s, naming the field", (_what, request, field) => {
    // Guards (P2): a request that cannot run as written is refused at plan, by the field to fix.
    expect(why(request)).toContain(field);
  });
});

describe("plan reads one plugin dir or several", () => {
  it("plans one plugin dir or several", () => {
    const one = plan(
      def({ task: () => ({ prompt: "p", plugin: "./a" }) }),
      fakeIo(),
      onFake(),
    );
    const many = plan(
      def({ task: () => ({ prompt: "p", plugin: ["./a", "./b"] }) }),
      fakeIo(),
      onFake(),
    );
    // Guards: a list of plugin dirs is a request, beside the one-dir spelling.
    expect(["plan" in one, "plan" in many]).toEqual([true, true]);
  });

  it("finds a checked skill in any plugin of a list", () => {
    const io = {
      ...fakeIo(),
      skillIds: (dir: string) => (dir === "./b" ? ["b:greet"] : ["a:other"]),
    };
    const check = scorer(
      {
        id: "t:fired",
        key: { fired: { kind: "skill", id: "b:greet" } },
        schema: keySchema,
      },
      () => 1,
    );
    const p = plan(
      def({
        score: check,
        task: () => ({ prompt: "p", plugin: ["./a", "./b"] }),
      }),
      io,
      onFake(),
    );
    // Guards: a skill loaded by the second plugin of a list is a skill the run loads.
    expect("plan" in p).toBe(true);
  });
});

describe("plan refuses a spend cap the harness cannot count", () => {
  const capped = def({ maxCostUsd: 1 });

  it("refuses maxCostUsd where runs report no USD cost", () => {
    const p = plan(
      capped,
      fakeIo(),
      onFake({
        costUsd: { kind: "unreported", why: "tokens only" },
      }),
    );
    // Guards (P2): a cap that could count nothing stops the eval before a run, naming the field and why.
    expect("why" in p && p.why).toMatch(
      /^maxCostUsd: .*tokens only.*drop maxCostUsd/,
    );
  });

  it.each([
    ["reports its cost", onFake({ costUsd: { kind: "reported" } })],
    ["says nothing of cost", onFake()],
  ])("plans the cap where the harness %s", (_what, target) => {
    // Guards: a cap the runs can count, or may, is not a refusal.
    expect("plan" in plan(capped, fakeIo(), target)).toBe(true);
  });

  it("plans an eval with no cap on a harness that reports no cost", () => {
    const p = plan(
      def(),
      fakeIo(),
      onFake({
        costUsd: { kind: "unreported", why: "tokens only" },
      }),
    );
    // Guards: only the cap is refused, never the harness.
    expect("plan" in p).toBe(true);
  });
});

/** A harness whose adapter declares no run defaults. */
const UNDECLARED = onFake({ defaults: UNDECLARED_RUN_DEFAULTS });

describe("plan refuses interceptTools on a harness whose adapter declares nothing", () => {
  const intercepting = def({
    task: () => ({
      prompt: "p",
      interceptTools: [{ tool: "Bash", when: { command: /git push/ } }],
    }),
  });

  it("refuses it before any run, rather than run the calls it denies (fail closed)", () => {
    const p = plan(intercepting, fakeIo(), UNDECLARED);
    // Guards (P1): an adapter with no run defaults ran requests as written, the intercepted tool included.
    expect("why" in p ? p.why : "planned").toMatch(/^interceptTools: /);
  });

  it("still plans a request without it on such a harness", () => {
    // Guards: the refusal is about the field, not about the harness.
    const bare = def({ task: () => ({ prompt: "p" }) });
    expect("plan" in plan(bare, fakeIo(), UNDECLARED)).toBe(true);
  });
});

describe("plan refuses experimental_stubs on a harness whose adapter declares nothing", () => {
  const stubbing = def({
    task: () => ({
      prompt: "p",
      experimental_stubs: [
        { name: "gh", rules: [{ argv: ["pr"], reply: { kind: "always" } }] },
      ],
    }),
  });

  it("refuses it before any run, rather than run the real tools (fail closed)", () => {
    const p = plan(stubbing, fakeIo(), UNDECLARED);
    // Guards (P1): an adapter with no run defaults ran requests as written, the real `gh` included.
    expect("why" in p ? p.why : "planned").toContain("experimental_stubs");
  });
});

/** Why `request` is refused where stubs can run: only its shape can refuse it. */
const stubsWhy = (request: object): string => {
  const p = callUntyped(
    plan,
    { ...def(), task: () => request },
    fakeIo(),
    onFake(),
  );
  return typeof p === "object" && p !== null && "why" in p ? String(p.why) : "";
};

describe("plan refuses stubs that could not run as written, where stubs can run", () => {
  it("plans a stub as written", () => {
    // Guards: silent on correct, before any refusal below.
    expect(
      stubsWhy({
        prompt: "p",
        experimental_stubs: [
          { name: "gh", rules: [{ argv: [/pr/], reply: { kind: "always" } }] },
        ],
      }),
    ).toBe("");
  });

  it.each([
    [
      "a stub whose pattern keeps state (a `g` flag)",
      {
        prompt: "p",
        experimental_stubs: [
          { name: "gh", rules: [{ argv: [/pr/g], reply: { kind: "always" } }] },
        ],
      },
      "experimental_stubs",
    ],
    [
      "two stubs of one name",
      {
        prompt: "p",
        experimental_stubs: [
          { name: "gh", rules: [{ argv: [], reply: { kind: "always" } }] },
          { name: "gh", rules: [{ argv: [], reply: { kind: "always" } }] },
        ],
      },
      "experimental_stubs",
    ],
    [
      "a stub with no rules",
      { prompt: "p", experimental_stubs: [{ name: "gh", rules: [] }] },
      "experimental_stubs",
    ],
  ])("refuses %s, naming the field", (_what, request, field) => {
    // Guards (P2): a stub that cannot run as written is refused at plan, by the field to fix.
    expect(stubsWhy(request)).toContain(field);
  });
});

describe("plan refuses experimental_workspace on a harness whose adapter declares nothing", () => {
  const copying = def({
    task: () => ({ prompt: "p", experimental_workspace: { dir: "." } }),
  });

  it("refuses it before any run, rather than run the agent in another tree (fail closed)", () => {
    const p = plan(copying, fakeIo(), UNDECLARED);
    // Guards (P1): an adapter with no run defaults would run the agent outside the copy.
    expect("why" in p ? p.why : "planned").toContain("experimental_workspace");
  });

  it("plans a workspace with request files on a harness that starts in the copy", () => {
    const p = callUntyped(
      plan,
      {
        ...def(),
        task: () => ({
          prompt: "p",
          project: { files: { "a.txt": "x" } },
          experimental_workspace: { dir: "." },
        }),
      },
      fakeIo(),
      onFake(),
    );
    // Guards: silent on correct: `project: { files }` is the overlay, not a clash.
    expect(typeof p === "object" && p !== null && "plan" in p).toBe(true);
  });
});

describe("plan refuses a workspace that could not run as written", () => {
  it.each([
    [
      "a workspace beside a project dir",
      { prompt: "p", project: "./p", experimental_workspace: { dir: "." } },
      "experimental_workspace and a project dir",
    ],
    [
      "a workspace with a blank dir",
      { prompt: "p", experimental_workspace: { dir: " " } },
      "experimental_workspace.dir",
    ],
    [
      "a workspace with an unknown deps kind",
      { prompt: "p", experimental_workspace: { dir: ".", deps: "pnpm" } },
      "experimental_workspace",
    ],
  ])("refuses %s, naming the field", (_what, request, field) => {
    const p = callUntyped(
      plan,
      { ...def(), task: () => request },
      fakeIo(),
      onFake(),
    );
    const why = typeof p === "object" && p !== null && "why" in p ? p.why : "";
    // Guards: a workspace that could not run as written is refused at plan, by the field to fix.
    expect(String(why)).toContain(field);
  });
});
