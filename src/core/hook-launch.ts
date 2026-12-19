/**
 * HOOK LAUNCH: whether the shell launched a hook program at all, the one
 * detector every reader of a hook's exit code asks (one-detector-no-drift):
 * the coverage probe of `runHook`, the guard battery, `check.hook` and
 * `check.hookFired`, and the loss rule every scored real-model run passes
 * (`./run-loss.ts`). 126/127 are the SHELL's codes (not executable / command
 * not found): the program never started, so nothing it "returned" is a
 * decision, and no surface may be credited with having run.
 *
 * Pure.
 */
import type { DeclaredHook, HookFacts, HookFire } from "./harness-driver.js";

/**
 * True when the exit code is the shell's own report that it never reached the
 * program — so nothing of the harness ran and no surface may be credited.
 *
 * 🔴 THE NUMBERS ARE MEASURED, NOT CITED. 126/127 are POSIX *conventions*; what
 * matters is what `spawnSync(cmd, { shell: true })` actually returns here.
 * Measured 2026-08-12, `/bin/sh` → dash (Debian), each case a real file:
 *
 * ```
 *  126 | direct non-executable    | ./noexec.sh      | out=""    | Permission denied
 *  127 | direct missing           | ./missing.sh     | out=""    | not found
 *  127 | bare unknown command     | nosuchcmd-xyz    | out=""    | not found
 *  127 | bad shebang (exists+x)   | ./badshebang.sh  | out=""    | env: 'nosuchinterp'
 *  126 | is a directory           | ./               | out=""    | Permission denied
 *    3 | real hook, exit 3        | ./exit3.sh       | out="ran" |
 *    0 | real hook, exit 0        | ./ok.sh          | out="ran" |
 * ```
 *
 * The exposure this closes: a harness may legitimately assert that a hook is
 * NOT executable (`assert.equal(runHook("./hooks/a.sh").exitCode, 126)`). That
 * test passes, records a check — and the unconditional probe used to credit
 * `hooks/a.sh` with an execution-tier record although only `/bin/sh` ran. The
 * file exists and IS a discovered surface, so `resolveProbe` resolves it happily.
 *
 * ⚠️ TWO SHAPES ARE DELIBERATELY MISSED, both toward SILENCE (a missed probe
 * costs one coverage line; a false grant costs the claim). Measured, same run:
 *
 * ```
 *    2 | sh + missing             | sh ./missing.sh          | out=""    | cannot open
 *    0 | sh + non-executable      | sh ./noexec.sh           | out="ran" |
 *    0 | bash + non-executable    | bash ./noexec.sh         | out="ran" |
 *  127 | ran, THEN failed to launch| ./ok.sh && ./missing.sh | out="ran" |
 * ```
 *
 *  - `sh <missing>` exits **2** under dash, which is Claude Code's BLOCK code —
 *    indistinguishable from a gate legitimately denying, so it cannot be encoded.
 *    It is also mostly moot: a path that does not exist was never discovered as a
 *    surface, and `resolveProbe` matches only discovered surfaces.
 *  - `sh <file>` / `bash <file>` on a non-executable file exit **0 and print
 *    "ran"** — the interpreter reads the file as an argument, so the exec bit is
 *    irrelevant and the hook genuinely EXECUTED. Those must keep attributing, and
 *    do.
 *  - A compound whose last leaf fails to launch reports 126/127 for the whole
 *    line even though an earlier leaf ran. We abstain: silence, not a false grant.
 *
 * A hook that deliberately exits 126/127 itself is missed the same way, and the
 * same direction.
 *
 * @internal Exported so the guard sweep asks the SAME question rather than
 * re-deriving it (one-detector-no-drift). It reads these codes for the opposite
 * purpose — not "may I credit this file with coverage?" but "may I score this
 * guard at all?" — and the answer is the same fact: the shell never reached the
 * program, so nothing the exit code says is the program's opinion. Not part of
 * the public API.
 */
export function shellNeverLaunched(
  status: number | null | undefined,
): status is 126 | 127 {
  return status === 126 || status === 127;
}

/**
 * Whether the shell launched a hook program at all — two facts, not a boolean
 * beside `blocked`, because "it could not run" is neither a block nor an allow.
 * ⚠️ ONLY WHEN NOTHING BLOCKED: `echo '{…deny…}'; ./missing` exits 127 with a
 * real deny, and the decision wins — the same rule the guard battery applies.
 */
export type HookLaunch =
  | { readonly kind: "launched" }
  | {
      readonly kind: "never-launched";
      readonly exit: 126 | 127;
      readonly why: string;
    };

/** What each shell code says, without claiming which file it was about. */
const SHELL_CODE_MEANING = {
  126: "exit 126, not executable: the hook script or a program it runs lacks the exec bit (chmod +x the file the shell names)",
  127: "exit 127, command not found: the hook command or a program it runs is missing",
} as const;

/**
 * The launch fact of one hook: whether it blocked, its exit code if known, and
 * what it printed (the shell's diagnostic is quoted when there is one).
 */
export function launchOf(
  blocked: boolean,
  exitCode: number | undefined,
  diagnostic: string,
): HookLaunch {
  if (blocked || !shellNeverLaunched(exitCode)) return { kind: "launched" };
  const said = diagnostic.split("\n").find((l) => l.trim() !== "");
  const quoted =
    said === undefined ? "" : " (the shell said: " + said.trim() + ")";
  return {
    kind: "never-launched",
    exit: exitCode,
    why: SHELL_CODE_MEANING[exitCode] + quoted,
  };
}

/** {@link launchOf} for a hook an agent run recorded. */
export const fireLaunch = (h: HookFire): HookLaunch =>
  launchOf(h.blocked, h.exit.reported ? h.exit.code : undefined, h.output);

/**
 * Whether every hook a real-model run fired was launched, as the run's facts
 * can tell:
 *
 * - `launched`: the hooks were observable and none reported 126/127 without a
 *   decision.
 * - `not-launched`: one was not; `hook` names it, `why` says what the shell
 *   said and what may cure it.
 * - `cannot-tell`: the harness did not report its hooks, and the run's world
 *   registers some, so whether they ran is unknown.
 * - `none-declared`: the hooks were not observable, and the world registers
 *   none, so there was nothing to launch.
 *
 * `declared` is what the caller that built the run's world read there; the
 * facts' own `declared` counts too.
 */
export type RunHookLaunch =
  | { readonly kind: "launched" }
  | {
      readonly kind: "not-launched";
      readonly hook: string;
      readonly event: string;
      readonly exit: 126 | 127;
      readonly why: string;
    }
  | { readonly kind: "cannot-tell"; readonly why: string }
  | { readonly kind: "none-declared" };

/** What may cure a hook the shell could not launch, by its code. */
const CURE = {
  126: "under a sandbox, the sandbox may have denied the file instead",
  127: "install the command where the run happens (in a container, in its image: env.image)",
} as const;

/** One fired hook's launch fact as a run's: `launched`, or why it never was. */
function runLaunchOf(h: HookFire): RunHookLaunch {
  const launch = fireLaunch(h);
  if (launch.kind === "launched") return launch;
  const hook = h.name === "" ? h.event : h.name;
  return {
    kind: "not-launched",
    hook,
    event: h.event,
    exit: launch.exit,
    why: `the hook ${hook} (${h.event}) never launched — ${launch.why}; ${CURE[launch.exit]}`,
  };
}

/** The first fired hook the shell never launched, as a run's launch fact. */
const firstUnlaunched = (fired: readonly HookFire[]): RunHookLaunch =>
  fired.map(runLaunchOf).find((l) => l.kind === "not-launched") ?? {
    kind: "launched",
  };

/** {@link RunHookLaunch} of one run's hook facts and the hooks its world declares. */
export function unlaunchedHook(
  facts: HookFacts,
  declared: readonly DeclaredHook[],
): RunHookLaunch {
  if (facts.observable) return firstUnlaunched(facts.fired);
  const registered = declared.length + facts.declared.length;
  return registered === 0
    ? { kind: "none-declared" }
    : {
        kind: "cannot-tell",
        why: `the run's world registers ${String(registered)} hook(s), but ${facts.harness} did not report whether they ran (${facts.why})`,
      };
}
