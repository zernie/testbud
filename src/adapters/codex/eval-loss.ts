/**
 * Why a Codex eval run was lost, as a cause testbud acts on (the driver's
 * `experimental_runLoss`), and the `RunOut` of one `codex exec` spawn.
 *
 * THE EVENTS: `codex exec --json` reports a refused turn as an `error` event
 * and a `turn.failed` event, each carrying only a message. The events are
 * decoded with a schema; the message is then matched for the harness's own
 * fixed wording, because no field says "rate limit". The wording, from
 * openai/codex `codex-rs/protocol/src/error.rs`: a usage limit prints
 * "You've hit your usage limit" (with U+2019 upstream, U+0027 in our capture,
 * so the match skips the apostrophe), the request retries give up with
 * "exceeded retry limit, last status: 429", and a limit refusal is "rate limit
 * exceeded: ...".
 *
 * WHEN AN `error` COUNTS: Codex may print an `error` event and then complete
 * the turn. Only a turn that failed (`turn.failed`) or a run that exited
 * non-zero is read as lost to what the error said; an `error` followed by
 * `turn.completed` on an exit 0 is no loss. A rate limit read off a run that
 * did not fail would stop the whole eval for nothing.
 *
 * Not named here: a logged-out Codex (`setup-failed`). No capture of what
 * `codex exec --json` prints for it exists yet, so such a run is lost one run
 * at a time, as `exited` or `harness-error`. Pure.
 */
import * as Schema from "effect/Schema";

import type { EvalDriver, RunOut } from "../../entries/harness/kit.js";

/** What the detector says of a run. */
export type CodexRunLoss = NonNullable<
  ReturnType<NonNullable<EvalDriver["experimental_runLoss"]>>
>;

/** Fixed Codex wording that names a rate or usage limit, lower-cased. */
const LIMIT_WORDING = [
  "hit your usage limit",
  "exceeded retry limit, last status: 429",
  "rate limit exceeded",
] as const;

const EventSchema = Schema.Struct({
  type: Schema.Literals(["error", "turn.failed", "turn.completed"]),
  message: Schema.optional(Schema.Unknown),
  error: Schema.optional(Schema.Unknown),
});
const isEvent = Schema.is(EventSchema);
const isString = Schema.is(Schema.String);
const isErrorBody = Schema.is(Schema.Struct({ message: Schema.String }));

/** One event that says how the turn went. */
type TurnEvent =
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "completed" };

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** A decoded line as the turn event it is, or none. */
function turnEvent(v: unknown): readonly TurnEvent[] {
  if (!isEvent(v)) return [];
  switch (v.type) {
    case "error":
      return [{ kind: "error", message: textOf(v.message) }];
    case "turn.failed":
      return [{ kind: "failed", message: failedMessage(v.error) }];
    case "turn.completed":
      return [{ kind: "completed" }];
  }
}

const textOf = (v: unknown): string => (isString(v) ? v : "");
const failedMessage = (v: unknown): string => (isErrorBody(v) ? v.message : "");

/** Every turn event of `stdout`, in order. */
const turnEvents = (stdout: string): readonly TurnEvent[] =>
  stdout.split(/\r?\n/).flatMap((line) => turnEvent(parseJson(line.trim())));

const messages = (events: readonly TurnEvent[]): readonly string[] =>
  events.flatMap((e) => (e.kind === "completed" ? [] : [e.message]));

const limited = (message: string): boolean =>
  LIMIT_WORDING.some((w) => message.toLowerCase().includes(w));

/** The cause a failed turn's messages name: a limit, or this turn's error. */
function failedLoss(said: readonly string[]): CodexRunLoss {
  const why = said.find((m) => m !== "") ?? "turn failed";
  return said.some(limited)
    ? { kind: "rate-limited", why }
    : { kind: "harness-error", why };
}

/** Whether a turn completed after the first error event. */
function completedAfterError(events: readonly TurnEvent[]): boolean {
  const first = events.findIndex((e) => e.kind === "error");
  return events.slice(first).some((e) => e.kind === "completed");
}

/**
 * Why a Codex run is lost, or null for no opinion: a rate or usage limit on a
 * turn that failed, or this turn's own error. The driver's
 * `experimental_runLoss`.
 */
export function codexRunLoss(out: Readonly<RunOut>): CodexRunLoss | null {
  const events = turnEvents(out.stdout);
  const said = messages(events);
  if (said.length === 0) return null;
  if (events.some((e) => e.kind === "failed") || out.code !== 0)
    return failedLoss(said);
  // An `error` on a run that exited 0 and never failed its turn: one run's
  // trouble at most, never a limit that stops the eval.
  return completedAfterError(events)
    ? null
    : {
        kind: "harness-error",
        why: said.find((m) => m !== "") ?? "codex error",
      };
}

/** What `spawnSync` reported of one `codex exec` run. */
export interface CodexSpawn {
  readonly status: number | null;
  readonly signal: string | null;
  readonly stdout: string | null;
  readonly stderr: string | null;
  readonly error?: Error;
}

/** A spawn error's code (`ENOENT`), when it carries one. */
const codeOf = (e: Readonly<Error>): string | undefined =>
  "code" in e && isString(e.code) ? e.code : undefined;

/**
 * The {@link RunOut} of one `codex exec` spawn. A kill leaves no status: -1
 * and the signal. The spawn's own error decides the rest: `ETIMEDOUT` is the
 * timeout's kill; `ENOBUFS` is a run that STARTED, was billed and printed more
 * than the buffer holds, so it stays a run a signal ended; any other code is
 * a process that never started, with the code, whose reach the engine reads
 * off it (a missing binary stops the eval, a prompt too long for the argument
 * list stops its case). Pure.
 */
export function codexRunOut(r: CodexSpawn): Readonly<RunOut> {
  const ran: Readonly<RunOut> = {
    code: r.status ?? -1,
    stdout: r.stdout ?? "",
    stderr: r.stderr ?? "",
    ...(r.signal === null ? {} : { signal: r.signal }),
  };
  if (r.error === undefined) return ran;
  const code = codeOf(r.error);
  if (code === "ETIMEDOUT") return { ...ran, timedOut: true };
  if (code === "ENOBUFS")
    return { ...ran, stderr: `${ran.stderr ?? ""}\n${r.error.message}` };
  const why = `codex could not start: ${r.error.message}`;
  return {
    ...ran,
    experimental_notStarted: code === undefined ? { why } : { why, code },
  };
}
