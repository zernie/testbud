/**
 * The one door to a person at the keyboard. It decides and opens in one call, so
 * there is no way to get a `Person` without the flags and the streams having been
 * read. ESLint refuses an import of `node:readline` in any other `.ts` file of
 * `src/` (#1712).
 */
import { createInterface } from "node:readline";
import { audienceFrom, type Audience, type Person } from "../core/audience.js";

/** Ask one question on a fresh readline, closing it after. */
function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise<string>((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

const AT_THE_KEYBOARD: Person = { kind: "person", ask };

/** How a command asks. */
export interface AskingCommand {
  /** `optedOutOfQuestions(args)`. */
  readonly optedOut: boolean;
  readonly machineOutput: boolean;
  /**
   * The streams that must be a terminal. `init` needs only stdin: with
   * `init | tee setup.log` its questions still reach the screen.
   */
  readonly needs: "stdin" | "stdin-and-stdout";
}

/** Who can answer this command's questions. */
export function audienceAtTerminal(command: AskingCommand): Audience {
  const stdout = command.needs === "stdin" || process.stdout.isTTY;
  return audienceFrom(
    { ...command, atTerminal: process.stdin.isTTY && stdout },
    AT_THE_KEYBOARD,
  );
}
