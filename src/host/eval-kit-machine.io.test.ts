/**
 * The host machine's `run.sh` (`./eval-kit-machine.io.ts`): how each way a
 * child ends reads as the outcome `run.sh` maps.
 */
import { describe, expect, it } from "vitest";
import { evalKitMachine, outcomeOf } from "./eval-kit-machine.io.js";

describe("outcomeOf", () => {
  it("keeps the exit, the signal, the timeout and the failed start apart", () => {
    const base = { kind: "ran", stdout: "out", stderr: "" } as const;
    // Guards: only a child that exited has a status; a timeout is named as one.
    expect(
      outcomeOf({ ...base, termination: { kind: "exited", code: 2 } }),
    ).toEqual({
      status: 2,
      signal: null,
      stdout: "out",
    });
    expect(
      outcomeOf({
        ...base,
        termination: { kind: "signalled", signal: "SIGKILL" },
      }),
    ).toEqual({ status: null, signal: "SIGKILL", stdout: "out" });
    expect(
      outcomeOf({ ...base, termination: { kind: "timed-out", afterMs: 50 } })
        .error,
    ).toEqual({ code: "ETIMEDOUT", message: "timed out after 50ms" });
    expect(
      outcomeOf({
        kind: "not-started",
        binary: "sh",
        code: "ENOENT",
        message: "spawn sh ENOENT",
      }).error,
    ).toEqual({ code: "ENOENT", message: "spawn sh ENOENT" });
  });

  it("runs a host command without blocking and reads its stdout", async () => {
    const r = await evalKitMachine.hostSh("printf hi", {
      cwd: process.cwd(),
      timeoutMs: 10_000,
    });
    // Guards: the host shell is the real one, read asynchronously.
    expect(r).toEqual({ status: 0, signal: null, stdout: "hi" });
  });
});
