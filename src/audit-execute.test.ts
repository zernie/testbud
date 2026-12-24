/**
 * Which harnesses the consented checks of `audit` ask, and what is said about
 * one that cannot answer. No model: starting one is handed in as a function.
 */
import { map } from "remeda";
import { afterEach, describe, expect, it } from "vitest";

import { ADAPTERS } from "./adapter-registry.js";
import {
  draftReferences,
  measureFiring,
  type AuditDriver,
} from "./audit-execute.js";
import type { AdoptabilityResult } from "./adoptability.js";
import type { NonEmpty } from "./core/harness-evidence.js";
import type { ModelAccess } from "./core/live-driver.js";
import { cleanupTmpDir } from "./core/test-utils.js";
import {
  REGISTERED,
  repoOnDisk,
  scanUnder,
  skillAt,
  skillText,
} from "./testing/shared-repo.test-support.js";

const FREE: ModelAccess = { kind: "subscription" };
const NONE: ModelAccess = { kind: "none", fix: "log in first" };
const NAMES = ADAPTERS.map((a) => a.name);
const withAccess = (access: ModelAccess): NonEmpty<AuditDriver> =>
  map(ADAPTERS, (adapter) => ({ adapter, access }));

const accessOnlyFor = (name: string): NonEmpty<AuditDriver> =>
  map(ADAPTERS, (adapter) => ({
    adapter,
    access: adapter.name === name ? FREE : NONE,
  }));

const dirs: string[] = [];
afterEach(() => {
  dirs.splice(0).forEach(cleanupTmpDir);
});
/** One skill in each harness's own folder, named for it. */
const report = () => {
  const dir = repoOnDisk({
    files: Object.fromEntries(
      REGISTERED.map((h) => [
        skillAt(h, `of-${h.layout.name}`).file,
        skillText(`of-${h.layout.name}`),
      ]),
    ),
  });
  dirs.push(dir);
  return scanUnder(dir, REGISTERED);
};

describe("measureFiring", () => {
  it("asks each harness about its own skills", async () => {
    const asked: string[] = [];
    const measured = await measureFiring({
      drivers: withAccess(FREE),
      report: report(),
      say: () => undefined,
      run: (own, { name }) => {
        asked.push(`${name}: ${own.skills.map((s) => s.name).join()}`);
        return Promise.resolve(name === NAMES[0]);
      },
    });
    // Guards: one harness asked about a skill only another loads.
    expect(asked).toEqual(NAMES.map((n) => `${n}: of-${n}`));
    expect(measured).toBe(true);
  });

  it("says which harness has no model, and runs nothing on it", async () => {
    const said: string[] = [];
    const measured = await measureFiring({
      drivers: withAccess(NONE),
      report: report(),
      say: (line) => said.push(line),
      run: () => Promise.reject(new Error("ran without a model")),
    });
    expect(measured).toBe(false);
    expect(said).toHaveLength(NAMES.length);
    NAMES.forEach((n, i) => {
      expect(said[i]).toContain(n);
    });
  });

  it("asks nobody when no skill can fire by itself", async () => {
    const said: string[] = [];
    const measured = await measureFiring({
      drivers: withAccess(NONE),
      report: { ...report(), skills: [] },
      say: (line) => said.push(line),
      run: () => Promise.reject(new Error("nothing to ask about")),
    });
    expect([measured, said]).toEqual([false, []]);
  });
});

describe("what measureFiring answers", () => {
  it("counts as measured whichever harness measured", async () => {
    const measured = await Promise.all(
      NAMES.map((only) =>
        measureFiring({
          drivers: withAccess(FREE),
          report: report(),
          say: () => undefined,
          run: (_own, { name }) => Promise.resolve(name === only),
        }),
      ),
    );
    expect(measured).toEqual(NAMES.map(() => true));
  });
});

const found = (ref: string): AdoptabilityResult => ({
  total: 2,
  broken: 1,
  brokenRefs: [{ kind: "file", ref, issue: "missing" }],
});
const drafting = (over: Partial<Parameters<typeof draftReferences>[0]>) => {
  const drafted: string[] = [];
  const said: string[] = [];
  const result = draftReferences({
    drivers: withAccess(FREE),
    say: (line) => said.push(line),
    noted: false,
    fileOf: (a) => `/r/${a.layout.instructionFile}`,
    draft: (_live, path) => {
      drafted.push(path);
      return Promise.resolve({ kind: "drafted", result: found(path) });
    },
    ...over,
  });
  return result.then((r) => ({ result: r, drafted, said }));
};

describe("draftReferences", () => {
  it("adds up what each harness's file refers to", async () => {
    const { result, drafted } = await drafting({});
    expect(drafted).toEqual(
      ADAPTERS.map((a) => `/r/${a.layout.instructionFile}`),
    );
    expect(result).toEqual({
      total: 2 * NAMES.length,
      broken: NAMES.length,
      brokenRefs: drafted.flatMap((p) => found(p).brokenRefs),
    });
  });

  it("reads one real file once, whatever names lead to it", async () => {
    // Guards: a linked mirror drafted, billed and counted twice.
    const { result, drafted } = await drafting({ fileOf: () => "/r/one.md" });
    expect(drafted).toEqual(["/r/one.md"]);
    expect(result).toEqual(found("/r/one.md"));
  });

  it("drafts a shared file with whichever harness has a model", async () => {
    // Guards: the first harness kept for a shared file, and the one that can
    // run never asked.
    const runs = await Promise.all(
      NAMES.map((only) =>
        drafting({
          drivers: accessOnlyFor(only),
          fileOf: () => "/r/one.md",
        }),
      ),
    );
    runs.forEach(({ drafted, said }) => {
      expect(drafted).toEqual(["/r/one.md"]);
      expect(said.join()).not.toContain("not measured");
    });
  });

  it("names the harness it could not measure, and why", async () => {
    const { result, said } = await drafting({
      draft: () => Promise.resolve({ kind: "not-measured", why: "no sandbox" }),
    });
    expect(result).toBeUndefined();
    NAMES.forEach((n, i) => {
      expect(said[i]).toContain(`(${n}): no sandbox`);
    });
  });

  it("says a missing model once in a run", async () => {
    const drivers = withAccess(NONE);
    expect((await drafting({ drivers })).said).toHaveLength(NAMES.length);
    expect((await drafting({ drivers, noted: true })).said).toEqual([]);
  });

  it("is undefined when no harness has an instruction file", async () => {
    const { result, drafted } = await drafting({ fileOf: () => undefined });
    expect([result, drafted]).toEqual([undefined, []]);
  });
});
