/**
 * `./hook-launch.ts`: the one detector of a hook the shell never launched.
 * `launchOf` reads 126/127 as "never launched" only when nothing blocked;
 * `unlaunchedHook` says, for one real-model run, whether its hooks launched,
 * which one did not, or that it cannot tell because hooks were declared and
 * not reported.
 */
import { describe, expect, it } from "vitest";
import type { HookFacts, HookFire } from "./harness-driver.js";
import { launchOf, shellNeverLaunched, unlaunchedHook } from "./hook-launch.js";

const fire = (
  code: number | undefined,
  blocked = false,
  name = "PreToolUse:Bash",
): HookFire => ({
  name,
  event: "PreToolUse",
  exit: code === undefined ? { reported: false } : { reported: true, code },
  blocked,
  output: "",
});

const observed = (...fired: HookFire[]): HookFacts => ({
  observable: true,
  declared: [],
  fired,
});

const DECLARED = [{ event: "PreToolUse", source: "./hooks/gate.sh" }];

describe("launchOf", () => {
  it.each([
    [126, false, "never-launched"],
    [127, false, "never-launched"],
    [127, true, "launched"],
    [0, false, "launched"],
    [2, true, "launched"],
    [undefined, false, "launched"],
  ] as const)("exit %s, blocked %s → %s", (code, blocked, kind) => {
    // Guards (P0): 126/127 is no decision only when nothing blocked; a deny printed before a 127 wins.
    expect(launchOf(blocked, code, "").kind).toBe(kind);
  });

  it("quotes the shell's first line", () => {
    const launch = launchOf(false, 127, "\n/bin/sh: 1: gate: not found\n");
    // Guards: the diagnostic the shell printed reaches the reader.
    expect(launch.kind === "never-launched" && launch.why).toContain(
      "gate: not found",
    );
  });

  it("shellNeverLaunched is the shell's two codes", () => {
    // Guards: one detector for 126/127, null and undefined included.
    expect(
      [126, 127, 0, 1, 2, null, undefined].map(shellNeverLaunched),
    ).toEqual([true, true, false, false, false, false, false]);
  });
});

describe("unlaunchedHook", () => {
  it.each([126, 127] as const)(
    "a fired hook that exited %i with no decision is not-launched, named with its exit",
    (code) => {
      const r = unlaunchedHook(observed(fire(0), fire(code)), []);
      // Guards (P0): the run's broken hook is found and named.
      expect(r).toMatchObject({
        kind: "not-launched",
        hook: "PreToolUse:Bash",
        event: "PreToolUse",
        exit: code,
      });
    },
  );

  it("a hook with no name is named by its event", () => {
    // Guards: the line always names something the author can find.
    expect(unlaunchedHook(observed(fire(126, false, "")), [])).toMatchObject({
      hook: "PreToolUse",
    });
  });

  it.each([
    ["blocked, then 127", fire(127, true)],
    ["exit 0", fire(0)],
    ["exit 1", fire(1)],
    ["exit 2, blocked", fire(2, true)],
    ["an unreported exit", fire(undefined)],
  ])("%s is launched", (_, f) => {
    // Guards (P0): a hook that ran, or decided, is never read as one that did not.
    expect(unlaunchedHook(observed(f), DECLARED)).toEqual({
      kind: "launched",
    });
  });

  it("names the cure by the code: the sandbox for 126, the image for 127", () => {
    const why = (code: number): string => {
      const r = unlaunchedHook(observed(fire(code)), []);
      return r.kind === "not-launched" ? r.why : "";
    };
    // Guards: 126 under a sandbox may be the sandbox, not the exec bit.
    expect(why(126)).toContain("sandbox");
    // Guards: 127 in a container is the image's missing command.
    expect(why(127)).toContain("env.image");
  });
});

describe("unlaunchedHook, when the harness reports no hooks", () => {
  it("unreported hooks: cannot tell when the world declares some, none-declared when it declares none", () => {
    const unseen: HookFacts = {
      observable: false,
      declared: [],
      harness: "blind-harness",
      why: "no hook lines",
    };
    // Guards (P0): declared hooks the harness did not report are neither launched nor not.
    expect(unlaunchedHook(unseen, DECLARED).kind).toBe("cannot-tell");
    expect(unlaunchedHook({ ...unseen, declared: DECLARED }, []).kind).toBe(
      "cannot-tell",
    );
    // Guards: nothing declared, nothing to launch.
    expect(unlaunchedHook(unseen, [])).toEqual({ kind: "none-declared" });
  });
});
