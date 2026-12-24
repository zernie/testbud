/**
 * The program `testbud eval` spawns for each eval file. It is the process EDGE
 * of {@link main} in `./eval-file-run.js`: it reads the file from `argv`, the trial
 * override from `TESTBUD_TRIALS`, and exits with the code `main` answers.
 *
 * `eval-file-run.ts` must start nothing when it is imported — the tests import
 * it — and an ES module has no `require.main` to tell
 * "imported" from "run as the program". So the program is this separate file.
 *
 * It is a COMPOSITION ROOT (listed in `CLI_ROOT`, eslint.config.mjs): it wires
 * the machine adapter that copies a repository, so `experimental_workspace`
 * works from an eval file the same way it does through `paid_runEval`, and the
 * harness the eval runs on: the one `testbud eval` resolved for the repository
 * (`TESTBUD_EVAL_HARNESS`). Without one an eval that names no `targets` is
 * refused, for the reason the command gives (`TESTBUD_EVAL_HARNESS_UNCHOSEN`).
 */
import { trialsOverride } from "./eval-entry.js";
import { main } from "./eval-file-run.js";
import { PICK_ENV, picksOf } from "./eval-pick.js";
import { calledFrom } from "./host/eval-call-site.io.js";
import { evalLockName } from "./eval-lock.js";
import { evalHost } from "./host/workspace-host.io.js";
import { evalFileTracking } from "./host/eval-file-tracking.io.js";
import { getAdapter } from "./adapter-registry.js";
import { evalKitMachine } from "./host/eval-kit-machine.io.js";
import { processFacts } from "./host/process-facts.io.js";
import { terminalPrinter } from "./host/terminal.io.js";
import { annotationsOf } from "./core/github-actions.js";
import { evalProcessOf } from "./eval-process.js";

const file = process.argv.at(2);
if (file === undefined) {
  console.error(
    "testbud: eval-entry expects one eval file. Run `testbud eval <file>`.",
  );
  process.exit(2);
}
const harness = process.env["TESTBUD_EVAL_HARNESS"];
// What the command said to choose it; absent when testbud resolved it itself.
const chosen = process.env["TESTBUD_EVAL_HARNESS_CHOSEN"];
// Why the command settled on no harness: read only by an eval with no `targets`.
const unchosen = process.env["TESTBUD_EVAL_HARNESS_UNCHOSEN"];
const adapter = harness === undefined ? undefined : getAdapter(harness);
if (harness !== undefined && adapter === undefined) {
  console.error(
    `testbud: eval-entry was told to drive the harness "${harness ?? ""}", which no adapter registers.`,
  );
  process.exit(2);
}
const picks = picksOf(process.env[PICK_ENV], file);
process.exit(
  await main(file, {
    ...(picks === undefined ? {} : { picks }),
    print: terminalPrinter(annotationsOf(processFacts().env)),
    readProcess: () => evalProcessOf(processFacts()),
    ...(adapter === undefined ? {} : { adapter }),
    ...(chosen === undefined ? {} : { chosen }),
    ...(unchosen === undefined ? {} : { unchosen }),
    machine: evalKitMachine,
    trials: trialsOverride(process.env["TESTBUD_TRIALS"]),
    host: evalHost,
    lockName: evalLockName(process.cwd(), file),
    tracking: evalFileTracking,
    calledFrom,
  }),
);
