/**
 * The context check of a six-concept eval run (`./eval-kit-context.ts`): on
 * by default, a run whose first request lacks an expected instruction file is
 * lost, and the channel is gone when the run is.
 */
import { expect, it } from "vitest";

import { LostRun } from "./core/eval-kit/execute.js";
import type { RunUsage } from "./core/eval-driver.js";
import { unreported } from "./core/reported.js";
import type { RequestCapture } from "./core/runtime.js";
import type { PluginLayout } from "./core/layout.js";
import { sharedSuite } from "./testing/harnesses.test-support.js";
import {
  CONTEXT_CHECK_DEFAULT,
  contextCheckOn,
  openRunContext,
  refuseMissingInstructions,
  withRunContext,
} from "./eval-kit-context.js";

const usage: RunUsage = {
  costUsd: unreported("h", "test"),
  tokens: unreported("h", "test"),
  cacheTokens: unreported("h", "test"),
  durationMs: 0,
};

const usageOf = (): RunUsage => usage;

const RULE = "Prefix every commit with APP-1.";

/** A capture whose one request reads `sent`; it records whether it was closed. */
function captureOf(layout: PluginLayout, sent: string | undefined) {
  const state = { closed: false };
  const capture: RequestCapture = {
    layout,
    open: () => ({
      env: { FAKE_CHANNEL: "on" },
      dir: "/fake/channel",
      reset: () => undefined,
      firstRequest: () => sent,
      close: () => {
        state.closed = true;
      },
    }),
  };
  return { capture, state };
}

const machine = (files: Readonly<Record<string, string>>) => ({
  textFiles: () => files,
});

sharedSuite("the context check of a six-concept eval run", (adapter) => {
  const FILE = adapter.layout.instructionFile;
  const capture = (sent: string | undefined) => captureOf(adapter.layout, sent);
  it("is on by default, and says where it cannot look", () => {
    // Guards: a run whose instructions did not arrive is not scored unless an eval says so.
    expect(CONTEXT_CHECK_DEFAULT).toBe("on");
    expect(contextCheckOn(capture(undefined).capture)).toEqual({
      kind: "checked",
    });
    // Guards: a harness that cannot show its request is unchecked, never passed.
    expect(contextCheckOn(undefined).kind).toBe("not-checked");
  });

  it("loses a run whose first request lacks an expected file, and keeps one that carried it", () => {
    const world = machine({ [FILE]: RULE });
    const lacking = openRunContext(
      capture("no rules here").capture,
      world,
      "/run",
    );
    // Guards (P0): a run measured without its instructions is lost, never scored.
    const thrown = (() => {
      try {
        refuseMissingInstructions(lacking, "h", usageOf);
        return undefined;
      } catch (e) {
        return e;
      }
    })();
    expect(thrown).toBeInstanceOf(LostRun);
    expect(thrown instanceof LostRun && thrown.cause).toEqual({
      kind: "instructions-missing",
      files: [FILE],
    });
    const carried = openRunContext(capture(RULE).capture, world, "/run");
    expect(() => {
      refuseMissingInstructions(carried, "h", usageOf);
    }).not.toThrow();
  });
});

sharedSuite(
  "the context check: what it scores and how long it lives",
  (adapter) => {
    const FILE = adapter.layout.instructionFile;
    const capture = (sent: string | undefined) =>
      captureOf(adapter.layout, sent);

    it("scores a run it could not observe, or that expected nothing", () => {
      // Guards: no request body or no channel is "cannot see", never a loss.
      const unseen = openRunContext(
        capture(undefined).capture,
        machine({ [FILE]: RULE }),
        "/run",
      );
      const nothing = openRunContext(capture("x").capture, machine({}), "/run");
      const blind = openRunContext(
        undefined,
        machine({ [FILE]: RULE }),
        "/run",
      );
      for (const c of [unseen, nothing, blind])
        expect(() => {
          refuseMissingInstructions(c, "h", usageOf);
        }).not.toThrow();
    });

    it("reads no project file on a harness with no channel", () => {
      const reads: string[] = [];
      const counting = {
        textFiles: (cwd: string) => {
          reads.push(cwd);
          return { [FILE]: RULE };
        },
      };
      const blind = openRunContext(undefined, counting, "/run");
      // Guards: a harness that cannot check pays no walk of the run's project.
      expect(reads).toEqual([]);
      expect(blind.finish().kind).toBe("unobservable");
    });

    it("hands the run its channel and closes it after, even when the run throws", async () => {
      const { capture: channel, state } = capture(RULE);
      const at = { machine: machine({ [FILE]: RULE }), cwd: "/run" };
      const env = await withRunContext(channel, at, (c) =>
        Promise.resolve(c.env),
      );
      // Guards: the run gets the channel's env, and the bodies never outlive it.
      expect(env).toEqual({ FAKE_CHANNEL: "on" });
      expect(state.closed).toBe(true);
      const again = capture(RULE);
      await expect(
        withRunContext(again.capture, at, () => Promise.reject(new Error("x"))),
      ).rejects.toThrow("x");
      expect(again.state.closed).toBe(true);
    });
  },
);
