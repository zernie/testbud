/** The mark that keeps a harness test's check off an eval's run. */
import { describe, expect, it } from "vitest";

import { fakeRun } from "./eval-kit/fake.js";
import { refuseTestOnly, testOnly } from "./test-only-check.js";

describe("a check no eval's run can answer", () => {
  const marked = testOnly(
    { kind: "sent", eval: (_run: object) => "judged" },
    "no eval records it",
  );

  it("judges what it was made for, and refuses an eval's run by name", () => {
    expect(marked.eval({})).toBe("judged");
    const message = "check.sent cannot score an eval's run: no eval records it";
    expect(() => marked.eval(fakeRun())).toThrow(message);
    expect(() => {
      refuseTestOnly(marked);
    }).toThrow(message);
    expect(() => {
      refuseTestOnly({ kind: "other" });
    }).not.toThrow();
  });
});
