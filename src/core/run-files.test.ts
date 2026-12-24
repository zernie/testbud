/** A path in a run's final tree: there, not there, or not readable, on either kind of run. */
import { describe, expect, it } from "vitest";

import { fakeRun } from "./eval-kit/fake.js";
import { traceOfSubagent } from "./run-facts.js";
import { filesLater, filesNow } from "./run-files.js";

describe("a path looked up", () => {
  const diskError = Object.assign(new Error("EISDIR: is a directory"), {
    code: "EISDIR",
  });
  const throwing = (e: Error) => ({
    file: (): never => {
      throw e;
    },
  });

  it("is present, absent, or unreadable with why", async () => {
    const files = { file: (p: string) => (p === "a" ? "" : null) };
    // Guards: an empty file is there.
    expect(filesNow(files, ["a", "b"])).toEqual([
      { path: "a", state: "present" },
      { path: "b", state: "absent" },
    ]);
    // Guards (P0): a path nobody could read is not absent.
    expect(filesNow(throwing(diskError), ["d"])).toEqual([
      { path: "d", state: "unreadable", why: diskError.message },
    ]);
    expect(filesNow(sub(), ["d"])).toMatchObject([{ state: "unreadable" }]);
    expect(
      await filesLater(
        fakeRun({
          file: () => Promise.resolve({ state: "unreadable", why: "no" }),
        }),
        ["d"],
      ),
    ).toEqual([{ path: "d", state: "unreadable", why: "no" }]);
  });

  it("does not hide an error that is not about the file", () => {
    expect(() => filesNow(throwing(new Error("a bug")), ["d"])).toThrow(
      "a bug",
    );
  });

  it("does not take a promise for text", () => {
    // What a JavaScript caller can hand it.
    const later: { file: (p: string) => null } = {
      // @ts-expect-error -- the types refuse a promise here
      file: () => Promise.resolve(null),
    };
    // Guards (P0): a promise is not null, so every path read as present.
    expect(filesNow(later, ["d"])).toMatchObject([{ state: "unreadable" }]);
  });

  const sub = () => traceOfSubagent({ name: "a", toolCalls: [], output: "" });
});
