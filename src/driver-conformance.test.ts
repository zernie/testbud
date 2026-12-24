/**
 * The driver conformance kit fires on each broken promise and stays silent on
 * a correct driver. The shipped adapters' own runs are in
 * `adapter-contract.test.ts`; here each check gets a planted defect, on every
 * registered harness's driver.
 */
import { it } from "vitest";
import assert from "node:assert/strict";
import * as R from "remeda";

import type { HarnessTestDriver } from "./core/harness-driver.js";
import type { TestableAdapter } from "./core/harness-test-spec.js";
import { readModelRun } from "./core/parsed-model-run.js";
import { runDriverConformance } from "./driver-conformance.js";
import { testProc } from "./eval.test-support.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";

/** `base` with one driver method replaced. */
async function adapterWith(
  base: TestableAdapter,
  patch: Partial<HarnessTestDriver>,
): Promise<TestableAdapter> {
  const driver = await base.harnessTestDriver();
  return {
    ...base,
    harnessTestDriver: () => Promise.resolve({ ...driver, ...patch }),
  };
}

const plantedDefects = (base: TestableAdapter): void => {
  it("a correct driver draws no finding", async () => {
    // Guards: silent on correct, before any "fails on broken" below.
    assert.deepEqual(await runDriverConformance(base, testProc()), {
      ok: true,
      failures: [],
    });
  });

  it("a write outside the run dir is a finding", async () => {
    // Guards: prepareWorld may never touch the user's world.
    const adapter = await adapterWith(base, {
      prepareWorld: () => ({
        kind: "ready",
        writes: [{ path: "/etc/evil", text: "" }],
        env: {},
      }),
    });
    const r = await runDriverConformance(adapter, testProc());
    assert.equal(r.ok, false);
    assert.ok(r.failures.some((f) => f.includes("/etc/evil")));
  });
};

const thirdPartyDriver = (base: TestableAdapter): void => {
  it("a driver with no runError still loses a crashed or killed run", async () => {
    const live = await base.liveDriver();
    // A driver written against the port before `runError`: a runner and a parser.
    const { runner, parse } = live.evalDriver;
    const adapter: TestableAdapter = {
      ...base,
      liveDriver: () =>
        Promise.resolve({ ...live, evalDriver: { runner, parse } }),
    };
    const r = await runDriverConformance(adapter, testProc());
    // Guards (P0): loss comes from the exit and the timeout every run has, not from an optional hook.
    assert.deepEqual(
      r.failures.filter((f) => f.includes("did not complete")),
      [],
    );
  });
};

sharedSuite(
  "driver conformance: a third-party driver with no runError",
  thirdPartyDriver,
);

const plantedObservations = (base: TestableAdapter): void => {
  it("a fire invented from a silent run is a finding", async () => {
    // Guards: "none fired" is never confused with "fired".
    const adapter = await adapterWith(base, {
      observeHooks: ({ declared }) => ({
        observable: true,
        declared,
        fired: [
          {
            name: "x",
            event: "Stop",
            exit: { reported: false },
            blocked: false,
            output: "",
          },
        ],
      }),
    });
    assert.equal((await runDriverConformance(adapter, testProc())).ok, false);
  });

  it("an undelivered extension in an empty project is a finding", async () => {
    const adapter = await adapterWith(base, {
      declaredExtensions: () => ["ghost"],
    });
    assert.equal((await runDriverConformance(adapter, testProc())).ok, false);
  });

  it("a versionCheck that accepts text with no version is a finding", () => {
    // Guards: an unparsable version becomes a refusal, never a run.
    const adapter = {
      ...base,
      runtime: {
        ...base.runtime,
        versionCheck: () => ({ kind: "supported", version: "0.0.0" }) as const,
      },
    };
    return runDriverConformance(adapter, testProc()).then((r) => {
      assert.equal(r.ok, false);
    });
  });
};

const plantedUsage = (base: TestableAdapter): void => {
  it("a usage or turn count invented from a silent run is a finding", async () => {
    // Guards (P0): an empty stream is not a free, zero-turn run.
    const live = await base.liveDriver();
    const parse: typeof live.evalDriver.parse = (out) => {
      const honest = readModelRun(live.evalDriver.parse, out, base.name);
      return {
        ...honest,
        turns: { state: "reported", value: 0 },
        usage: { ...honest.usage, costUsd: { state: "reported", value: 0 } },
      };
    };
    const adapter: TestableAdapter = {
      ...base,
      liveDriver: () =>
        Promise.resolve({ ...live, evalDriver: { ...live.evalDriver, parse } }),
    };
    const r = await runDriverConformance(adapter, testProc());
    assert.equal(r.ok, false);
    assert.ok(r.failures.some((f) => f.includes("usage.costUsd")));
    assert.ok(r.failures.some((f) => f.includes("turns")));
    // Guards (P0): the six-concept eval's run port carries the invented 0 to the scorer, so it is a finding there too.
    assert.ok(r.failures.some((f) => f.startsWith("run port:")));
  });
};

sharedSuite(
  "driver conformance: a usage invented from a silent run is a finding",
  plantedUsage,
);

const plantedShape = (base: TestableAdapter): void => {
  it("a parser result the port's schema refuses is a finding naming the field", async () => {
    const live = await base.liveDriver();
    const own = live.evalDriver.parse;
    // A wrapping adapter that breaks one strict field of the built-in result.
    const broken: Record<string, unknown> = { toolCalls: 5 };
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- what a JavaScript wrapper hands back, which the type would refuse.
    const parse = ((out) => ({ ...own(out), ...broken })) as typeof own;
    const adapter: TestableAdapter = {
      ...base,
      liveDriver: () =>
        Promise.resolve({ ...live, evalDriver: { ...live.evalDriver, parse } }),
    };
    const r = await runDriverConformance(adapter, testProc());
    // Guards (P0): a result the loss rule would lose as parse-failed is caught by the kit first.
    assert.equal(r.ok, false);
    assert.ok(r.failures.some((f) => f.includes("toolCalls")));
  });
};

const plantedVerdict = (base: TestableAdapter): void => {
  it("a verdict that loses a clean silent run is a finding, never a crash", async () => {
    const live = await base.liveDriver();
    const adapter: TestableAdapter = {
      ...base,
      liveDriver: () =>
        Promise.resolve({
          ...live,
          evalDriver: {
            ...live.evalDriver,
            experimental_runLoss: () => ({
              kind: "rate-limited",
              why: "planted",
            }),
          },
        }),
    };
    const r = await runDriverConformance(adapter, testProc());
    // Guards (P0): a verdict that stops every eval on a clean run is caught
    // by the kit, as a finding that names the cause.
    assert.equal(r.ok, false);
    assert.ok(r.failures.some((f) => f.includes("rate-limited")));
  });
};

const undeclaredRunDefaults = (base: TestableAdapter): void => {
  it("a driver that declares no run defaults conforms", async () => {
    const live = R.omit(await base.liveDriver(), ["runDefaults"]);
    const adapter: TestableAdapter = {
      ...base,
      liveDriver: () => Promise.resolve(live),
    };
    // Guards (#1403): declaring nothing is allowed; what it costs is that a
    // request naming a field is refused (`core/eval-kit/field-support.test.ts`).
    assert.deepEqual(await runDriverConformance(adapter, testProc()), {
      ok: true,
      failures: [],
    });
  });
};

sharedSuite(
  "driver conformance: a driver that declares no run defaults",
  undeclaredRunDefaults,
);

const olderRunDefaults = (base: TestableAdapter): void => {
  it("run defaults in the older shape are a finding naming the adapter, never a crash", async () => {
    const live = await base.liveDriver();
    // What a JavaScript adapter written before the tagged shape declares.
    const runDefaults: unknown = {
      model: "haiku",
      tools: ["Read"],
      timeoutMs: 60_000,
    };
    const adapter: TestableAdapter = {
      ...base,
      liveDriver: () =>
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the older shape, which the type refuses.
        Promise.resolve({ ...live, runDefaults } as typeof live),
    };
    const r = await runDriverConformance(adapter, testProc());
    // Guards: the older shape is refused by the adapter's name and points at the tagged tools field.
    assert.equal(r.ok, false);
    assert.ok(
      r.failures.some(
        (f) => f.includes(base.name) && f.includes('kind: "passed", tools'),
      ),
      r.failures.join("\n"),
    );
  });
};

sharedSuite(
  "driver conformance: run defaults in the older shape are a finding",
  olderRunDefaults,
);

sharedSuite(
  "driver conformance: a verdict that loses a clean run is a finding",
  plantedVerdict,
);

sharedSuite(
  "driver conformance: a result outside the parser port is a finding",
  plantedShape,
);

sharedSuite(
  "driver conformance: silent on correct, fires on a planted write",
  plantedDefects,
);

sharedSuite(
  "driver conformance: a planted observation or version is a finding",
  plantedObservations,
);
