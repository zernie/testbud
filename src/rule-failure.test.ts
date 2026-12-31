/**
 * A rule that throws ends the run by name (testbud#1658): a check that broke
 * and stayed silent would read as a clean repository.
 */
import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { pricesOf } from "./core/weight-by-kind.js";
import type { HarnessAdapter } from "./core/adapter.js";
import { cleanupTmpDir } from "./core/test-utils.js";
import { runCliInProcess, type CliResult } from "./host/cli-in-process.io.js";
import { RULES } from "./rules/index.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import { healthyRepo } from "./testing/planted-problems.test-support.js";
import { repoOnDisk } from "./testing/shared-repo.test-support.js";

/** The rule set the built CLI reads: the same module, so the same objects. */
const BUILT_RULES = pathToFileURL(
  resolve(import.meta.dirname, "..", "dist", "rules", "index.js"),
).href;

/** The built rule `id`. */
async function builtRule(id: string): Promise<object> {
  const built: unknown = await import(BUILT_RULES);
  const rules: unknown = Reflect.get(Object(built), "RULES");
  const all: readonly unknown[] = Array.isArray(rules) ? rules : [];
  const rule = all.find((r) => Reflect.get(Object(r), "id") === id);
  if (typeof rule !== "object" || rule === null || !("findings" in rule))
    throw new Error(`${id} is no module`);
  return rule;
}

const planted = (): never => {
  throw new TypeError("the planted failure");
};

/** `verb` on a healthy repository, with the built rule `id` throwing. */
async function whileBroken(
  adapter: HarnessAdapter,
  o: { readonly verb: string; readonly id: string },
): Promise<CliResult> {
  const cwd = repoOnDisk({
    files: {
      ...healthyRepo(adapter),
      ".testbudrc.json": JSON.stringify({ harnesses: { [adapter.name]: {} } }),
    },
  });
  const rule = await builtRule(o.id);
  const findings: unknown = Reflect.get(rule, "findings");
  Reflect.set(rule, "findings", planted);
  try {
    return await runCliInProcess([o.verb], { cwd });
  } finally {
    Reflect.set(rule, "findings", findings);
    cleanupTmpDir(cwd);
  }
}

/** Whether the rule's own surface is subagents, and this agent has none. */
const lacksSurfaceOf = (adapter: HarnessAdapter, id: string): boolean =>
  !adapter.subagents &&
  RULES.some((r) => r.id === id && r.surface[0] === "subagent");

/** Every rule that costs points. */
const PRICED = RULES.filter((r) => pricesOf(r).length > 0).map((r) => r.id);

sharedSuite("a rule that throws", (adapter) => {
  describe.each(["lint", "audit"])("%s", (verb) => {
    // Guards: a silent catch around a rule.
    it.each(PRICED)("fails and names %s", async (id) => {
      const run = await whileBroken(adapter, { verb, id });
      // `lint` does not ask a rule about a surface this agent lacks, and says so.
      const isSkipped = run.stdout.includes(`${id}:\n\n  – n/a`);
      expect(isSkipped).toBe(verb === "lint" && lacksSurfaceOf(adapter, id));
      if (isSkipped) return;
      expect(run.exitCode).toBe(2);
      expect(run.stderr).toContain(id);
      expect(run.stderr).toContain("the planted failure");
    });
  });
});
