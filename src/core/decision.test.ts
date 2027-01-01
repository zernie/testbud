import { describe, expect, it } from "vitest";
import { sidesOf } from "../testing/decision.test-support.js";
import { NOBODY, settle, type Person } from "./audience.js";
import { saysYes, settled, withoutAsking, type Decision } from "./decision.js";

const asks: Decision<string, "nobody"> = {
  unattended: "nobody",
  attended: (ask) => ask("Go? "),
};
const answering = (answer: string): Person => ({
  kind: "person",
  ask: () => Promise.resolve(answer),
});

describe("settle", () => {
  it("gives a person the question, and nobody the value written for nobody", async () => {
    expect(await settle(answering("yes"), asks)).toBe("yes");
    expect(await settle(NOBODY, asks)).toBe("nobody");
  });

  it("never runs the asking side with nobody there", async () => {
    // Guards: an unattended run waiting for an answer, whatever the decision is (#1712).
    const trap: Decision<never, "ok"> = {
      unattended: "ok",
      attended: () => Promise.reject(new Error("asked with nobody there")),
    };
    expect(await settle(NOBODY, trap)).toBe("ok");
  });
});

it("settled and withoutAsking ask nothing, whoever is there", async () => {
  expect(await sidesOf(settled("x"))).toEqual({
    unattended: "x",
    attended: "x",
    asked: [],
  });
  expect(await sidesOf(withoutAsking(asks), "yes")).toEqual({
    unattended: "nobody",
    attended: "nobody",
    asked: [],
  });
});

it("a decision cannot be written without its unattended side", () => {
  // @ts-expect-error -- Guards: a question that forgets the run with nobody there.
  const forgot: Decision<string> = { attended: (ask) => ask("Go? ") };
  expect(forgot).toBeDefined();
});

describe("saysYes", () => {
  it.each(["y", "Y", "yes", "YES"])("%s is a yes", async (answer) => {
    expect(await saysYes(answering(answer).ask, "Go?")).toBe(true);
  });

  it.each(["", "n", "yep", "no"])("%j is a no", async (answer) => {
    // Guards: a bare Enter never spends quota or runs a command.
    expect(await saysYes(answering(answer).ask, "Go?")).toBe(false);
  });
});
