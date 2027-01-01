/** The door's own job: which streams it reports, and what comes back from a question. */
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { LeftUnanswered, NOBODY } from "../core/audience.js";
import { audienceAtKeyboard, stdinFor } from "./keyboard.io.js";

/** This process with these streams; a pipe has no `isTTY` at all, as in Node. */
function streams(tty: { readonly stdin?: true; readonly stdout?: true }) {
  const stdin = Object.assign(new PassThrough(), { isTTY: tty.stdin });
  const stdout = Object.assign(new PassThrough(), { isTTY: tty.stdout });
  vi.stubGlobal(
    "process",
    Object.create(process, {
      stdin: { value: stdin },
      stdout: { value: stdout },
    }),
  );
  return { stdin, stdout };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The person at a stubbed keyboard, and the two ends of it. */
function atKeyboard() {
  const ends = streams({ stdin: true, stdout: true });
  const audience = audienceAtKeyboard(() => true);
  if (audience.kind !== "person") throw new Error("expected a person");
  return { ...ends, ask: audience.ask };
}

it("reports which streams are a terminal, and is nobody when told no", () => {
  streams({ stdin: true });
  const mayAsk = vi.fn(() => false);
  expect(audienceAtKeyboard(mayAsk)).toBe(NOBODY);
  expect(mayAsk).toHaveBeenCalledWith({ stdin: true, stdout: undefined });
});

it("prints the question and resolves to the trimmed answer", async () => {
  const { stdin, stdout, ask } = atKeyboard();
  const answer = ask("Go? ");
  stdin.write("  yes \n");
  expect(await answer).toBe("yes");
  expect(String(stdout.read())).toContain("Go? ");
});

it("rejects when the person leaves instead of answering", async () => {
  const { stdin, ask } = atKeyboard();
  const answer = ask("Go? ");
  stdin.end();
  // Guards: Ctrl-D ending the command as if it had succeeded, with nothing done.
  await expect(answer).rejects.toBeInstanceOf(LeftUnanswered);
});

it("a started program gets the keyboard only with somebody there", () => {
  expect(stdinFor(NOBODY)).toBe("ignore");
  streams({ stdin: true, stdout: true });
  expect(stdinFor(audienceAtKeyboard(() => true))).toBe("inherit");
});
