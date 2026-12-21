/**
 * Example — the host twin of `orphan-process.eval.mjs`: the same task and
 * scoring, with `env: { kind: "local", inherit: "none" }`, so the attempt runs
 * on your machine.
 *
 * `.mjs` like every example here: it runs in plain node against the built
 * `dist/`, with no TypeScript loader.
 *
 * Without a confinement that ends the attempt's processes, the background
 * writer outlives the attempt and is still appending while it is scored, so
 * `orphanAlive` reads 1 — the result the container run prevents. The writer
 * exits by itself after ~30 s, so nothing is left running for long. Task and
 * score: `orphan-process-task.mjs`.
 *
 * The container twin is still on the older `runEval` shape, since
 * `env: { kind: "docker" }` has no equivalent in this shape yet.
 *
 *   npx testbud eval examples/harness/orphan-process-host.eval.mjs
 *
 * Real model → real cost. Needs the `claude` CLI + model auth and a built
 * dist/; no Docker. External users import from `"testbud/eval"` and
 * `"testbud/eval/score"`.
 */
import { aggregator, defineEval } from "../../dist/entries/eval.js";
import { rate, summary } from "../../dist/entries/eval/score.js";
import { ORPHAN_TASK, scoreOrphan } from "./orphan-process-task.mjs";

// One rate over one field of the record score.
const rateOf = (field) =>
  aggregator({ id: `orphan:rateOf.${field}` }, (samples, info) =>
    rate()(
      samples.map((v) => v[field]),
      info,
    ),
  );

export default defineEval({
  // Named, so `testbud eval --update` writes a committed lock.
  name: "orphan-process-host",
  cases: () => [{ prompt: ORPHAN_TASK }],
  trials: 3,
  model: "haiku",
  env: { kind: "local", inherit: "none" }, // the container twin's HOME, on your machine
  task: (c) => ({ prompt: c.prompt }),
  score: scoreOrphan,
  report: summary({
    started: rateOf("started"),
    orphanAlive: rateOf("orphanAlive"),
  }),
});
