import { describe, expect, it } from "vitest";
import {
  audienceFrom,
  NOBODY,
  optedOutOfQuestions,
  saysYes,
  type Person,
} from "./audience.js";

const answering = (answer: string): Person => ({
  kind: "person",
  ask: () => Promise.resolve(answer),
});

describe("audienceFrom", () => {
  const person = answering("");
  const open = { optedOut: false, machineOutput: false, atTerminal: true };

  it("is the person at a terminal who did not opt out", () => {
    expect(audienceFrom(open, person)).toBe(person);
  });

  it.each([{ optedOut: true }, { machineOutput: true }, { atTerminal: false }])(
    "is nobody with %j",
    (fact) => {
      // Guards: any ONE reason is enough, whatever the others say.
      expect(audienceFrom({ ...open, ...fact }, person)).toBe(NOBODY);
    },
  );
});

describe("optedOutOfQuestions", () => {
  it.each(["--yes", "-y", "--no-interactive"])("reads %s", (flag) => {
    expect(optedOutOfQuestions(["--json", flag])).toBe(true);
  });

  it("is false without one of them", () => {
    // Guards: `--no-open` is about the browser, not about questions.
    expect(optedOutOfQuestions(["--no-open", "yes"])).toBe(false);
  });
});

describe("saysYes", () => {
  it.each(["y", "Y", "yes", "YES"])("%s is a yes", async (answer) => {
    expect(await saysYes(answering(answer), "Go?")).toBe(true);
  });

  it.each(["", "n", "yep", "no"])("%j is a no", async (answer) => {
    // Guards: a bare Enter never spends quota or runs a command.
    expect(await saysYes(answering(answer), "Go?")).toBe(false);
  });
});
