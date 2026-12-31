/**
 * What Claude Code says it started with, read off its init line, on written
 * streams. The binary's own line is pinned in `./started-with.real-agent.test.ts`.
 */
import { describe, expect, it } from "vitest";

import { startedWithOf } from "./started-with.js";

const line = (value: unknown): string => JSON.stringify(value);
const INIT = { type: "system", subtype: "init" };

describe("startedWithOf", () => {
  it("reads the tools of the first init line", () => {
    const stream = [
      line({ type: "system", subtype: "hook_started" }),
      line({ ...INIT, tools: ["Read", "mcp__a__b"] }),
      line({ ...INIT, tools: ["Bash"] }),
    ].join("\n");
    // Guards: a run is judged by what it started with, not by a later session's line.
    expect(startedWithOf(stream)).toEqual({
      state: "reported",
      value: { tools: ["Read", "mcp__a__b"] },
    });
  });

  it("says nothing of tools an init line leaves out", () => {
    // Guards: an older binary that prints no list is not one that started with none.
    expect(startedWithOf(line(INIT))).toEqual({ state: "reported", value: {} });
  });

  it.each([
    ["no init line", line({ type: "result" })],
    ["no JSON", "boom"],
    ["nothing", ""],
  ])("reports nothing on %s", (_what, stdout) => {
    // Guards: "cannot tell" is never read as an empty start.
    expect(startedWithOf(stdout)).toMatchObject({ state: "unreported" });
  });
});
