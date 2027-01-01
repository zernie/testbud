/**
 * `hook-script-exists` — a file a COMPILED hook line needs (the runtime, the
 * program, its stamp) is not on disk, so the hook never runs; or a line testbud
 * wrote is no longer the one it would write. The files come from the hook-line
 * plan, never from reading a line.
 *
 * One missing file is ONE finding, however many config files wire it: the first
 * is where to fix it, the rest are `related`. A stale line costs nothing: the
 * hook still runs. See docs/rules/hook-script-exists.md.
 */
import { defineRule, type Finding, type ScanInput } from "../core/rule.js";
import { ADVICE } from "../core/weight-by-kind.js";

type Said = Finding<"missing" | "stale">;

const isDependency = (path: string): boolean =>
  path.split("/").includes("node_modules");

/**
 * The finding names WHY nobody noticed, the part the author cannot see: a hook
 * wired fail-open turns "cannot load" into the same silence as "nothing to
 * say". `compile` wires every reminder to fail open on purpose, and a
 * hand-written `|| true` does the same.
 */
function missingMessage(script: string): string {
  const silent =
    "a fail-open ending (`|| exit 0`, `|| true`) makes a hook that cannot load " +
    "look like one with nothing to say";
  return isDependency(script)
    ? `hook runner "${script}" is referenced but not installed: every hook it starts fails to load, and ${silent}. Install dependencies (npm ci), or point the hook at a runner that exists.`
    : `hook script "${script}" is referenced but missing: the hook never runs, and ${silent}.`;
}

function missing(scan: ScanInput, hook: ScanInput["hooks"][number]): Said {
  const script = scan.spokenPath(hook.script);
  // A report built by hand carries no hook lines: the script itself is the file.
  const [path = scan.repoPath(hook.script), ...rest] = scan.configsWiring(
    hook.script,
  );
  return {
    kind: "finding",
    path,
    ...(rest.length === 0 ? {} : { related: rest.map((p) => ({ path: p })) }),
    subject: script,
    message: missingMessage(script),
    weighedAs: "missing",
    fix: {
      surface: hook.script,
      cause: `hook script "${hook.script}" does not exist on disk`,
      edit: `Create "${hook.script}" or fix its path. The hook references a script that isn't on disk, so it silently never runs.`,
      confidence: "likely",
    },
    harnesses: hook.harnesses,
  };
}

const findings = (scan: ScanInput): readonly Said[] => [
  ...scan.hooks
    .filter((h) => h.status === "missing")
    .map((h) => missing(scan, h)),
  ...scan.staleHooks.map(
    (h): Said => ({
      kind: "finding",
      path: h.file,
      subject: h.event,
      message:
        `${h.event} hook \`${h.command}\` wires ${h.ref} but is not the ` +
        "line `testbud compile` writes for it — its command or its failure policy " +
        "(`onFailure`): edited or stale. Recompile (`testbud compile`).",
      weighedAs: "stale",
      harnesses: h.harnesses,
    }),
  ),
];

export const hookScriptExists = defineRule({
  id: "hook-script-exists",
  runs: "per-plugin",
  needs: "shellHooks",
  group: "structural",
  bucket: "external-decidable",
  surface: ["hook"],
  defaultSeverity: "warn",
  cure: { cli: "compile" },
  summary:
    "A file a compiled hook line needs (runtime, program, stamp) exists.",
  detector: "scanHookScripts over the hook inventory (status 'missing')",
  upstreamPrevention: "a compiled hook is self-contained (no external script)",
  // The hook of a stale line still runs.
  weights: { missing: { price: "missing-hook" }, stale: ADVICE },
  findings,
});
