/**
 * The support table: what an adapter that declares nothing gets, for every
 * request field a harness would have to act on. The fixtures are keyed by
 * those fields, so a field added later does not compile here without a value.
 */
import { describe, expect, it } from "vitest";
import { UNDECLARED_RUN_DEFAULTS, type RunDefaults } from "../live-driver.js";
import { runDefaultsVerdict } from "../run-defaults-parse.js";
import { FIELD_SUPPORT, unsupported } from "./field-support.js";
import { onFake, TAKES_ALL } from "./fake-run.test-support.js";
import type { HarnessField } from "./request-meaning.js";
import type { PlannedRequest } from "./planned-request.js";
import { resolvePlanned } from "./resolve.js";

/** One request per field, naming only that field. */
const NAMING: { readonly [F in HarnessField]: PlannedRequest } = {
  model: { prompt: "p", model: "m" },
  effort: { prompt: "p", effort: "high" },
  tools: { prompt: "p", tools: [], allowedTools: [] },
  allowedTools: { prompt: "p", allowedTools: [] },
  permissionMode: { prompt: "p", permissionMode: "look" },
  settings: { prompt: "p", settings: { a: 1 } },
  extensions: { prompt: "p", extensions: [{ kind: "plugin", dir: "./plug" }] },
  stubSkillBodies: { prompt: "p", stubSkillBodies: true },
  interceptTools: { prompt: "p", interceptTools: [{ tool: "T" }] },
  experimental_stubs: {
    prompt: "p",
    experimental_stubs: [
      { name: "gh", rules: [{ argv: [], reply: { kind: "always" } }] },
    ],
  },
  experimental_workspace: {
    prompt: "p",
    experimental_workspace: { dir: "." },
  },
};
const FIELDS = Object.entries(NAMING);

const BARE = {
  harness: "third-party",
  defaults: UNDECLARED_RUN_DEFAULTS,
} as const;

/** What an adapter must declare and nothing it may leave out. */
const REQUIRED_ONLY: RunDefaults = {
  model: TAKES_ALL.model,
  tools: TAKES_ALL.tools,
  settings: TAKES_ALL.settings,
  timeoutMs: 1,
};

describe("the support table", () => {
  it.each(FIELDS)(
    "refuses %s, by name, on an adapter that declares nothing",
    (field, request) => {
      // Guards (P1, #1403): a field nobody declared reached the lock and the report of a run that dropped it.
      expect(unsupported(request, BARE)).toMatch(new RegExp(`^${field}\\b`));
      expect(resolvePlanned(request, {}, BARE)).toHaveProperty("why");
    },
  );

  it.each(FIELDS)("takes %s where the adapter declares it", (_f, request) => {
    // Guards: silent on correct, for every row.
    expect(unsupported(request, onFake())).toBeUndefined();
  });

  it.each([
    ["effort", NAMING.effort],
    ["allowedTools", NAMING.allowedTools],
    ["permissionMode", NAMING.permissionMode],
    ["extensions", NAMING.extensions],
  ] as const)("refuses %s an adapter left out", (field, request) => {
    const on = { harness: "h", defaults: REQUIRED_ONLY };
    // Guards (#1403): an optional declaration left out is a refusal, never a silent pass.
    expect(unsupported(request, on)).toMatch(new RegExp(`^${field}\\b`));
  });

  it("refuses an effort the eval names, as it refuses the request's own", () => {
    // Guards: `EvalDef.effort` reaches a harness that takes none through the def, not the request.
    expect(resolvePlanned({ prompt: "p" }, { effort: 2 }, BARE)).toHaveProperty(
      "why",
    );
  });

  it("plans a request that names none of them on such an adapter", () => {
    // Guards: the refusal is about a field, never about the adapter.
    expect(resolvePlanned({ prompt: "p" }, {}, BARE)).not.toHaveProperty("why");
  });
});

describe("the support table, by what a field names", () => {
  it.each([
    ["an MCP tool", "mcp__github__create_issue"],
    ["a permission rule", "Bash(git *)"],
    ["a word that is no tool's name", "default"],
  ])("refuses %s in tools before any run, naming it", (_what, name) => {
    const request = { prompt: "p", tools: ["Read", name], allowedTools: [] };
    // Guards (P1, #1401): a harness may drop such a name silently and start the run without the tool.
    expect(unsupported(request, onFake())).toContain(JSON.stringify(name));
    // Guards: the same name is fine where it only approves.
    expect(
      unsupported({ prompt: "p", allowedTools: [name] }, onFake()),
    ).toBeUndefined();
  });

  it("refuses an extension of a kind no eval installs, naming it", () => {
    const extensions = [{ kind: "acme:theme", dir: "./t" }] as const;
    // Guards: a harness's own kind reached no install, so the run started without it.
    expect(unsupported({ prompt: "p", extensions }, onFake())).toContain(
      '"acme:theme"',
    );
  });

  it("takes an empty list of extensions on an adapter that installs none", () => {
    // Guards: a list that asks for nothing is not a field to refuse.
    expect(unsupported({ prompt: "p", extensions: [] }, BARE)).toBeUndefined();
  });

  it("has fixtures for each row", () => {
    expect(new Set(Object.keys(NAMING))).toEqual(
      new Set(Object.keys(FIELD_SUPPORT)),
    );
  });
});

describe("the defaults a driver returns", () => {
  it("keep an effort and a plugin declaration through the parse", () => {
    // Guards: a declaration the parser dropped would refuse a field the harness takes.
    expect(runDefaultsVerdict("h", TAKES_ALL)).toMatchObject({
      defaults: { effort: { kind: "passed" }, plugin: { kind: "passed" } },
    });
  });
});
