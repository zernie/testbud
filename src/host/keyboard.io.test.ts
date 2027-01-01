/** The door's own job: which streams count, and that an answer comes back trimmed. */
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { audienceAtTerminal, type AskingCommand } from "./keyboard.io.js";

const command: AskingCommand = {
  optedOut: false,
  machineOutput: false,
  needs: "stdin-and-stdout",
};

/** This process with these streams, each a terminal or not. */
function streams(tty: { readonly stdin: boolean; readonly stdout: boolean }) {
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

it("needs both streams, unless the command needs only stdin", () => {
  streams({ stdin: true, stdout: false });
  expect(audienceAtTerminal(command).kind).toBe("nobody");
  // Guards: `init | tee setup.log` skipping its questions and taking defaults.
  expect(audienceAtTerminal({ ...command, needs: "stdin" }).kind).toBe(
    "person",
  );
});

it.each(["stdin", "stdin-and-stdout"] as const)(
  "is nobody when stdin is a pipe (needs %s)",
  (needs) => {
    streams({ stdin: false, stdout: true });
    expect(audienceAtTerminal({ ...command, needs }).kind).toBe("nobody");
  },
);

it("prints the question and resolves to the trimmed answer", async () => {
  const { stdin, stdout } = streams({ stdin: true, stdout: true });
  const audience = audienceAtTerminal(command);
  if (audience.kind !== "person") throw new Error("expected a person");
  const answer = audience.ask("Go? ");
  stdin.write("  yes \n");
  expect(await answer).toBe("yes");
  expect(String(stdout.read())).toContain("Go? ");
});
