/**
 * What the Codex run defaults declare is a fact about how testbud spawns
 * `codex exec`, so each refusal here is pinned to that fact: while the runner
 * takes no environment of the run, a stub directory on the run's PATH is never
 * found, and the request must be refused rather than run against the real
 * tools. A runner that starts forwarding the run's env breaks the type check
 * below, and only then may the declaration change (after a probe shows Codex's
 * shell inherits that PATH).
 */
import { describe, expect, expectTypeOf, it } from "vitest";
import { codexEvalRunner } from "./eval.js";
import type { CodexRunOptions } from "./run-args.js";
import { codexRunDefaults } from "./run-defaults.js";

describe("the Codex run defaults", () => {
  it("say a named model, an effort and settings reach the run", () => {
    // Guards: each is in the runner's input, so the plan lets it through rather than refusing it.
    expectTypeOf<
      Parameters<typeof codexEvalRunner>[0]
    >().toExtend<CodexRunOptions>();
    expectTypeOf<Parameters<typeof codexEvalRunner>[0]>().toHaveProperty(
      "settings",
    );
    expect(codexRunDefaults.model.kind).toBe("named-only");
    expect(codexRunDefaults.effort?.kind).toBe("passed");
    expect(codexRunDefaults.settings.kind).toBe("passed");
  });

  it("refuse experimental_stubs while the Codex runner takes no run environment", () => {
    // Guards (P1): the runner's input has no env, so the run's PATH never reaches codex.
    expectTypeOf<Parameters<typeof codexEvalRunner>[0]>().not.toHaveProperty(
      "env",
    );
    // Guards (P1): so stubs are refused, never laid where codex cannot see them.
    expect(codexRunDefaults.experimental_stubs?.kind).toBe("refused");
  });

  it("refuse env.home while the Codex runner takes no run environment", () => {
    // Guards (P1): with no env on the runner's input, codex reads the person's own home.
    expect(codexRunDefaults.experimental_home?.kind).toBe("refused");
  });

  it("refuse a workspace copy, saying why", () => {
    // Guards: a request with experimental_workspace on Codex is refused before any run, with a reason.
    const how = codexRunDefaults.experimental_workspace;
    expect(how?.kind).toBe("refused");
    expect(how?.kind === "refused" && how.why.trim() !== "").toBe(true);
  });
});
