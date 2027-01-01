/**
 * The one door to the person at the keyboard. ESLint refuses an import of
 * `node:readline`, and a started program that inherits stdin, in any other `.ts`
 * file of `src/` (#1712).
 */
import { createInterface } from "node:readline";
import { LeftUnanswered, NOBODY, type Audience } from "../core/audience.js";

/** Ask one question on a fresh readline, closing it after. */
function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise<string>((resolve, reject) => {
    // Ctrl-D and Ctrl-C close the line without an answer. After an answer the
    // promise is settled already, so this does nothing.
    rl.once("close", () => {
      reject(new LeftUnanswered());
    });
    rl.question(question, (answer) => {
      resolve(answer.trim());
      rl.close();
    });
  });
}

/** Which of this process's streams are a terminal (Node leaves it undefined on a pipe). */
export interface Terminal {
  readonly stdin: boolean;
  readonly stdout: boolean;
}

/** The person at the keyboard when `mayAsk` says this run may ask, else nobody. */
export function audienceAtKeyboard(
  mayAsk: (terminal: Terminal) => boolean,
): Audience {
  const at = { stdin: process.stdin.isTTY, stdout: process.stdout.isTTY };
  return mayAsk(at) ? { kind: "person", ask } : NOBODY;
}

/**
 * The stdin of a program testbud starts, which may have questions of its own
 * (pnpm asks before it rebuilds `node_modules`): the keyboard only when somebody
 * is there. With nobody, the program gets no input and has to decide or fail.
 */
export function stdinFor(audience: Audience): "inherit" | "ignore" {
  return audience.kind === "person" ? "inherit" : "ignore";
}
