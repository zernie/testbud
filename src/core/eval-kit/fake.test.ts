/**
 * `fakeRun`, `fakeTrace`, `fakeIo` and `fakeSample` (`./fake.ts`): the public doubles a
 * user tests a scorer, `cases`, `task` and a report with.
 */
import { describe, expect, it } from "vitest";
import { experimental_skillFired } from "./scorers.js";
import { isCannotTell } from "./cannot-tell.js";
import { fakeContext, fakeIo, fakeRun, fakeSample, fakeTrace } from "./fake.js";
import { check } from "../../check.js";
import { runReport } from "./run-report.js";
import { rate } from "./statistics.js";

describe("fakeRun", () => {
  it("is a run in which nothing happened, never one that reported zeros", async () => {
    const run = fakeRun();
    // Guards: an unset usage fact is unreported, so a cost scorer reads "cannot tell", not $0.
    expect(run.usage.costUsd.state).toBe("unreported");
    expect(run.turns.state).toBe("unreported");
    // Guards: no file and no shell unless the test gives them.
    expect((await run.file("any")).state).toBe("absent");
    expect((await run.sh("true")).state).toBe("not-started");
    // Guards: no subagent list unless the test gives one, so a subagent
    // scorer under test reads "cannot tell", not "none ran".
    expect(run.experimental_subagents.observable).toBe(false);
    // Guards: the fake refuses an un-awaited read as a live run does.
    expect((): unknown => Reflect.get(run.file("any"), "state")).toThrow(
      "run.file returns a Promise: await it",
    );
  });

  it("takes the fields the test is about and scores like a real run", async () => {
    const fired = fakeRun({
      output: "done",
      skills: {
        observable: true,
        fired: [{ id: "p:a", outcome: { state: "succeeded" }, resultText: "" }],
      },
    });
    const ctx = fakeContext(undefined);
    // Guards: a scorer reads the given field off the fake as off a live run.
    expect(await experimental_skillFired("p:a")(fired, ctx)).toBe(true);
    expect(fired.output).toBe("done");
    const blind = fakeRun({
      skills: { observable: false, harness: "h", why: "not streamed" },
    });
    // Guards: a fake can stand for a harness that cannot see the fact.
    expect(isCannotTell(await experimental_skillFired("p:a")(blind, ctx))).toBe(
      true,
    );
  });
});

describe("fakeTrace", () => {
  it("is a run in which nothing happened, and a count nobody gave is unknown", () => {
    const t = fakeTrace();
    expect(check.tool("Bash", { max: 0 }).eval(t).verdict).toBe("pass");
    expect(check.writes({ none: ["a.txt"] }).eval(t).verdict).toBe("pass");
    // Guards: a turn budget over a trace with no count must not read as 0 turns, a pass.
    expect(check.turns({ max: 3 }).eval(t).verdict).toBe("unknown");
  });

  it("takes the fields the test is about", () => {
    const t = fakeTrace({
      output: "done",
      turns: 5,
      toolCalls: [
        {
          name: "Skill",
          input: { skill: "p:a" },
          resultText: "",
          outcome: { state: "succeeded" },
        },
      ],
    });
    // Guards: a given count replaces the refusing one.
    expect(check.turns({ max: 3 }).eval(t).verdict).toBe("fail");
    // Guards: the output is also the reply, so a reply check and an output check agree.
    expect(check.output("done", { eachReply: true }).eval(t).verdict).toBe(
      "pass",
    );
    // Guards: a skill call in `toolCalls` is not hidden behind "no skill fired".
    expect(check.skill("p:a").eval(t).verdict).toBe("pass");
  });
});

describe("fakeIo", () => {
  it("reads one plugin's name and its skill folders", () => {
    const io = fakeIo({ plugin: "demo", skills: ["greet"] });
    expect(io.skillNames("./any")).toEqual(["greet"]);
    expect(io.pluginName("./any")).toBe("demo");
  });

  it("loads the plugin's skills beside the project's, by the names a run reports", () => {
    const io = fakeIo({
      plugin: "demo",
      skills: ["greet", "wave"],
      projectSkills: ["wave"],
    });
    // Guards: a double that spelled a skill otherwise than a run does would pass a scorer that never matches.
    expect(io.skills({}).map((s) => s.id)).toEqual([
      "wave",
      "greet",
      "demo:wave",
    ]);
  });

  it("names the harness's instruction file, the one given or a default", () => {
    // Guards: a task that writes the rules file under test reads its name here.
    expect(fakeIo().instructionFile).toBe("AGENTS.md");
    expect(fakeIo({ instructionFile: "RULES.md" }).instructionFile).toBe(
      "RULES.md",
    );
  });

  it("reads a declared file and refuses one it was not given", () => {
    const io = fakeIo({ files: { "a.md": "text" } });
    // Guards: a missing declared file is refused, never read as empty.
    expect(io.read("a.md")).toBe("text");
    expect(() => io.read("b.md")).toThrow();
  });
});

describe("fakeSample", () => {
  it("is a scored run a report reads like the engine's own", () => {
    const xs = [true, false, true].map((value, index) =>
      fakeSample({ case: { id: index }, value, index }),
    );
    const report = runReport(rate(), xs, []);
    // Guards: a report over fakes counts every given run, so a user's report test means what it says.
    expect(report.need().k).toBe(2);
    expect(report.need().n).toBe(3);
  });

  it("reports nothing it was not given", () => {
    const x = fakeSample({ case: null, value: 1 });
    // Guards: unset usage is unreported, never a zero cost a mean would average in.
    expect(x.usage.costUsd.state).toBe("unreported");
    expect([x.index, x.trial]).toEqual([0, 0]);
  });
});
