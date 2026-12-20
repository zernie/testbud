/**
 * What a run tells its reader besides its result, as DATA. The engine hands
 * each {@link Notice} to an injected {@link Notify} the moment it arises (so a
 * run that throws later loses none) and never prints or asks where it runs;
 * only the printer a root builds knows the channel ({@link lineOf}).
 */
import { workflowCommand, type Annotations } from "./github-actions.js";

/** The level of a notice GitHub shows as an annotation. */
export type NoticeLevel = "warning" | "notice";

/** Something a run tells its reader besides its result. */
export type Notice =
  /** A GitHub annotation on Actions; elsewhere `warning` → `console.warn`, `notice` → `console.log`. */
  | {
      readonly kind: "annotated";
      readonly level: NoticeLevel;
      readonly text: string;
    }
  /** A line of the run's log (`console.error`), on every machine. */
  | { readonly kind: "log"; readonly text: string }
  /** A warning never annotated (`console.warn`), on every machine. */
  | { readonly kind: "warning"; readonly text: string }
  /** A caveat on a measurement, written straight to stderr, on every machine. */
  | { readonly kind: "caveat"; readonly text: string };

/** Where a run hands each notice as it arises. Required wherever a notice can arise. */
export type Notify = (notice: Notice) => void;

/** What a root hands a run: its own output, and where its notices go. */
export interface Printer {
  /** One line of the run's own output (the report), on stdout. */
  readonly say: (text: string) => void;
  readonly notify: Notify;
}

/**
 * The call that prints a line: `console.log`, `console.warn`, `console.error`,
 * or a raw write to stderr. Each notice keeps the call it was printed with, so
 * a spy on one of them sees what it always saw.
 */
export type Sink = "log" | "warn" | "error" | "stderr";

/** One printed line: its text and the call that prints it. */
export interface Line {
  readonly sink: Sink;
  readonly text: string;
}

/** An annotated notice: a workflow command on Actions, else a plain warn or log. */
function annotatedLine(
  n: Extract<Notice, { readonly kind: "annotated" }>,
  annotations: Annotations,
): Line {
  if (annotations === "github")
    return { sink: "log", text: workflowCommand(n.level, n.text) };
  return { sink: n.level === "warning" ? "warn" : "log", text: n.text };
}

/** How `n` prints for a reader shown `annotations`. Pure. */
export function lineOf(n: Notice, annotations: Annotations): Line {
  switch (n.kind) {
    case "annotated":
      return annotatedLine(n, annotations);
    case "log":
      return { sink: "error", text: n.text };
    case "warning":
      return { sink: "warn", text: n.text };
    case "caveat":
      return { sink: "stderr", text: n.text };
  }
}
