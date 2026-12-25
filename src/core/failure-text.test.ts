/** What the CLI prints for an error nobody caught: whose fault it says it is. */
import { expect, test } from "vitest";
import { failureText } from "./failure-text.js";

const thrownBy = (act: () => unknown): unknown => {
  try {
    return act();
  } catch (e) {
    return e;
  }
};

test("an error of the engine is called a bug in testbud, with the way to report it", () => {
  const text = failureText(thrownBy(() => JSON.parse("{")));
  expect(text).toContain("bug in testbud");
  expect(text).toContain("TESTBUD_DEBUG=1");
  expect(text).toContain("https://github.com/zernie/testbud/issues");
  // Guards: one line, so it is read.
  expect(text).not.toContain("\n");
});

test("a message testbud wrote is printed as it is", () => {
  class Refusal extends TypeError {}
  expect(failureText(new Error("no such file"))).toBe("no such file");
  // Guards: a subclass is an error thrown on purpose, whatever it extends.
  expect(failureText(new Refusal("give it a name"))).toBe("give it a name");
  expect(failureText("plain")).toBe("plain");
});
