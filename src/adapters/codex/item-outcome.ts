/**
 * What became of a completed `codex exec --json` item, from its `status` and
 * its exit code (measured on 0.153.0: a command carries both, an MCP call only
 * the status). A call a hook or a rule refused prints no item at all, so it is
 * ABSENT from the run rather than `denied` here; `declined` is the status the
 * protocol keeps for one.
 *
 * Pure.
 */
import type { ParsedModelRun } from "../../entries/harness/kit.js";

type CallOutcome = ParsedModelRun["toolCalls"][number]["outcome"];

const NO_STATUS =
  "the `codex exec --json` item carries no final status or exit code";

const BY_STATUS: ReadonlyMap<unknown, CallOutcome> = new Map([
  ["completed", { state: "succeeded" }],
  ["failed", { state: "failed" }],
  ["declined", { state: "denied" }],
]);

/** The outcome of one completed item. A non-zero exit is never a success. */
export function itemOutcome(
  item: Readonly<Record<string, unknown>>,
): CallOutcome {
  const code = item.exit_code;
  const byStatus = BY_STATUS.get(item.status);
  if (typeof code !== "number")
    return byStatus ?? { state: "unknown", why: NO_STATUS };
  const byCode = { state: code === 0 ? "succeeded" : "failed" } as const;
  return byStatus === undefined || byStatus.state === "succeeded"
    ? byCode
    : byStatus;
}
