/**
 * The version of the harness's binary, or why no run may start on it: not on
 * this machine, too old, or it printed nothing a version reads from.
 *
 * Pure.
 */
import * as Result from "effect/Result";

import type { HarnessRuntime } from "./runtime.js";
import type { AgentVersion } from "./world-host.js";
import type { WorkspaceRefusal } from "./world-refusal.js";

/** The version `runtime` accepts, or the refusal. */
export function acceptedVersion(
  runtime: Pick<HarnessRuntime, "name" | "agentBinary" | "versionCheck">,
  asked: AgentVersion,
  // eslint-disable-next-line functional/prefer-immutable-types -- effect/Result is a library class instance; its shape is not ours to freeze.
): Result.Result<string, WorkspaceRefusal> {
  const { name: harness, agentBinary: binary } = runtime;
  if (asked.kind === "not-installed")
    return Result.fail({ kind: "harness-not-installed", harness, binary });
  const raw = asked.text;
  const check = runtime.versionCheck(raw);
  switch (check.kind) {
    case "supported":
      return Result.succeed(check.version);
    case "too-old":
      return Result.fail({ ...check, kind: "harness-too-old", harness });
    case "unparsable":
      return Result.fail({ kind: "harness-version-unparsable", harness, raw });
  }
}
