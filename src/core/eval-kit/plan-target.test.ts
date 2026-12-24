/**
 * The plan matches each run with the harness it goes to, before any run: a
 * battery with runs on two harnesses, a model of the wrong one, a field that
 * moved into the harness value, and a scored skill no run loads.
 */
import { describe, expect, it } from "vitest";

import { scorer, type EvalDef } from "./def.js";
import {
  callUntyped,
  fakeHarness,
  fakeIo,
  harnessNamed,
  onFake,
} from "./fake-run.test-support.js";
import { fakeIo as fakePluginIo } from "./fake.js";
import { plan } from "./plan.js";

const keySchema = {
  "~standard": {
    version: 1 as const,
    vendor: "test",
    validate: (value: unknown) => ({ value }),
  },
};

/** Why the eval over `requests`, one case each, is refused; "" when it is planned. */
const whyRequests = (
  requests: readonly object[],
  over: Partial<EvalDef<{ n: number }, number, object>> = {},
  io = fakeIo(),
): string => {
  const p = callUntyped(
    plan,
    {
      cases: () => requests.map((_, n) => ({ n })),
      trials: 1,
      score: () => 1,
      report: () => ({}),
      ...over,
      task: (c: { readonly n: number }) => requests[c.n],
    },
    io,
    onFake(),
  );
  return typeof p === "object" && p !== null && "why" in p ? String(p.why) : "";
};

describe("plan names the new place of a field that moved", () => {
  it.each([
    ["plugin", ["./a", "./b"], 'extensions: [{ kind: "plugin", dir: "./a" }, '],
    ["skillsDir", "./s", 'extensions: [{ kind: "skills", dir: "./s" }]'],
    [
      "tools",
      ["Read"],
      'harness: <the harness\'s function>({ tools: ["Read"] })',
    ],
    ["allowedTools", [], "({ allowedTools: [] })"],
    ["settings", { a: 1 }, '({ settings: {"a":1} })'],
    ["permissionMode", "ask", '({ permissionMode: "ask" })'],
  ])("refuses %s", (field, value, fix) => {
    const why = whyRequests([{ prompt: "p", [field]: value }]);
    // Guards: an eval written before the harness value is told what to write, before any run.
    expect(why).toContain(`unknown field ${field}: `);
    expect(why).toContain(fix);
  });

  it("reads a field written as undefined as one that is absent", () => {
    const request = {
      prompt: "p",
      plugin: undefined,
      model: undefined,
      project: undefined,
    };
    // Guards (P1): a request built with a missing variable is the request without the field.
    expect(whyRequests([request])).toBe("");
  });
});

describe("plan matches each run with the harness it names", () => {
  const named = { prompt: "p", harness: fakeHarness() };
  const other = { prompt: "p", harness: harnessNamed("other")() };

  it("plans runs that all name the eval's harness, or none of which does", () => {
    // Guards: silent on correct.
    expect(whyRequests([named, named])).toBe("");
    expect(whyRequests([{ prompt: "p" }, { prompt: "q" }])).toBe("");
  });

  it("refuses runs only some of which name their harness", () => {
    // Guards (P0): the unnamed run would go wherever the eval was started, so the command line chose what was compared.
    expect(whyRequests([named, { prompt: "p" }])).toMatch(
      /^case 0 names its harness \(fake\) and case 1 names none/,
    );
  });

  it("refuses a run on another harness than the eval's", () => {
    // Guards (P0): a run on the wrong harness publishes a number for the one it names.
    expect(whyRequests([other])).toContain("the run names the other harness");
  });

  it("refuses one model of the eval's for runs on two harnesses", () => {
    // Guards (P1): each harness has its own model names.
    expect(whyRequests([named, other], { model: "m" })).toMatch(
      /^model: .*"m".*fake and other/,
    );
  });

  it("names the harness value a case holds, and what to hold instead", () => {
    const why = whyRequests([named], {
      cases: () => [Object.assign({ n: 0 }, { on: { at: fakeHarness() } })],
    });
    // Guards: the lock could not hash such a case, and the author is told the way out.
    expect(why).toMatch(/^cases\.0\.on\.at is a harness/);
  });
});

describe("plan checks a scored skill against what each run loads", () => {
  const checking = (id: string) => ({
    score: scorer(
      { id: "t:fired", key: { kind: "skill", id }, schema: keySchema },
      () => 1,
    ),
  });
  const request = { prompt: "p" };
  const io = fakePluginIo({
    plugin: "demo",
    skills: ["greet", "wave"],
    projectSkills: ["wave"],
  });

  it.each(["greet", "demo:greet", "wave", "demo:wave"])("plans %s", (word) => {
    // Guards: a skill is found by the author's name, the project's own included.
    expect(whyRequests([request], checking(word), io)).toBe("");
  });

  it("refuses a name no run loads, and lists those that are loaded", () => {
    // Guards (P1): the check would read every run as "did not fire".
    expect(whyRequests([request], checking("gret"), io)).toContain(
      "wave, greet, demo:wave",
    );
  });

  it("refuses a setup whose skills cannot be read", () => {
    const broken = {
      ...io,
      skills: () => {
        throw new Error("the plugin extension is gone");
      },
    };
    // Guards: a missing directory is found before any run, not inside the first.
    expect(whyRequests([request], {}, broken)).toBe(
      "the plugin extension is gone",
    );
  });
});
