/**
 * The terminal half of core's {@link Printer}: the one place a run's report
 * and notices reach the console. A root builds it once, from
 * `annotationsOf(env)`; the engine only ever holds the `Notify` it hands in.
 */
import type { Annotations } from "../core/github-actions.js";
import { lineOf, type Line, type Printer } from "../core/notice.js";

/** Print `line` with the call it names. */
function print(line: Line): void {
  switch (line.sink) {
    case "log":
      console.log(line.text);
      return;
    case "warn":
      console.warn(line.text);
      return;
    case "error":
      console.error(line.text);
      return;
    case "stderr":
      process.stderr.write(`${line.text}\n`);
      return;
  }
}

/** The printer for a reader shown `annotations`: the report on stdout, each notice as {@link lineOf} says. */
export function terminalPrinter(annotations: Annotations): Printer {
  return {
    say: (text) => {
      console.log(text);
    },
    notify: (notice) => {
      print(lineOf(notice, annotations));
    },
  };
}
