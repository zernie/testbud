/**
 * ⚠️ EXPERIMENTAL — A/B a skill against a REAL disposable service (R3), end to end.
 *
 * Wraps an eval of the migrator skill (run through `paid_runEval`) in a throwaway
 * Postgres: run the skill for real, then verify the REAL resulting DB state — the
 * question promptfoo can't answer cheaply. See docs/evals.md § Experimental.
 *
 * ⚠️ SAFETY — R3 runs a model-driven skill FOR REAL, and OUTSIDE testbud's
 * sandbox: the sandbox lets a run reach only the model's hosts, so the skill
 * could not reach the Postgres from inside it. The eval says so by name
 * (`sandbox: { dangerouslyUnsandboxed }` below), and `experimental_services`
 * makes a run that forgets that refused before trial 1 instead of scoring every
 * trial as a failed migration. So the ENVIRONMENT is the isolation: run this in a
 * DISPOSABLE one (CI job / throwaway VM / a dev box with no production access),
 * point the task at the disposable DB ONLY, and keep real credentials out of the
 * run — the eval's default env (`{ kind: "local", inherit: "none" }`) scrubs them.
 * Do NOT run it where DATABASE_URL / AWS_* / ~/.ssh reach real systems.
 *
 *   node examples/harness/measure-with-service.mjs   # needs Docker + claude + model auth
 *
 * Real model → real work ($0 beyond your subscription). Write-don't-run without both.
 */
import {
  experimental_startServices,
  experimental_dockerRuntime,
} from "../../dist/entries/fixtures.js";
// A real model is spawned only inside a testbud runner (testbud#586): the run
// goes through the programmatic door, which prints the report itself.
import { defineEval, paid_runEval } from "../../dist/entries/eval.js";
import { rate, summary } from "../../dist/entries/eval/score.js";

if (!experimental_dockerRuntime.available()) {
  console.log("⊘ SKIPPED — no Docker daemon reachable (this tier needs one)");
  process.exit(77); // testbud SKIP_EXIT_CODE — a loud skip, never a false pass
}

const svc = await experimental_startServices(
  {
    db: {
      image: "postgres:16-alpine",
      env: { POSTGRES_PASSWORD: "test", POSTGRES_DB: "app" },
      port: 5432,
      // `-h 127.0.0.1` forces pg_isready over TCP inside the container. Postgres's
      // temp init server is socket-only, so it answers on TCP only once the REAL
      // post-init server is up (and `app` exists) — race-free. (A `{ tcp }` probe
      // would false-positive: docker-proxy accepts the host port before Postgres.)
      ready: { exec: "pg_isready -U postgres -h 127.0.0.1 -d app" },
      seed: "psql -U postgres -d app -c 'create table users (id int)'",
    },
  },
  experimental_dockerRuntime,
);
// Tear the containers down even when the run throws.
let report;
try {
  const outcome = await paid_runEval(
    defineEval({
      name: "migrator: applies the migration to a real Postgres",
      // The prompt carries the FULL connection string incl. the password — with
      // the default throwaway env there is no ambient PGPASSWORD, so the agent needs it here.
      cases: () => [
        {
          prompt:
            `Apply migration.sql to the Postgres at ` +
            `postgresql://postgres:test@${svc.endpoints[0]}/app . Then stop.`,
        },
      ],
      // trials: 1 — per-RUN container lifecycle, so a persistent side effect would
      // make later trials pass for free. See docs § Experimental.
      trials: 1,
      model: "sonnet",
      // ONE configuration (skill only): the container lives for the whole run, so a
      // baseline arm would share this DB and leave `age` behind, crediting the
      // skill for free. A clean baseline/skill A/B needs per-arm DB reset
      // (a later increment); until then, measure the skill directly.
      task: (c) => ({
        prompt: c.prompt,
        extensions: [{ kind: "plugin", dir: "./skills/migrator" }],
        project: {
          files: { "migration.sql": "ALTER TABLE users ADD COLUMN age int;" },
        },
      }),
      score: () => {
        // verify the REAL resulting DB state — the whole point of R3
        const cols = svc.handles.db
          .exec(
            "psql -U postgres -d app -tAc " +
              "\"select column_name from information_schema.columns where table_name='users'\"",
          )
          .stdout.split("\n")
          .map((s) => s.trim());
        return cols.includes("age");
      },
      report: summary({ migrated: rate() }),
      // The services the agent must reach. In the sandbox no run could reach
      // them, so declaring them turns a 0% "skill failed" into a refusal.
      experimental_services: svc,
      // The sandbox shuts the service out, so this run goes without it, on
      // purpose and by name. In a container or VM that isolates the run, write
      // sandbox: { external: "<what isolates it>" } instead.
      sandbox: {
        dangerouslyUnsandboxed:
          "R3: the skill must reach the disposable Postgres, which the sandbox shuts out",
      },
    }),
  );
  report = "report" in outcome ? outcome.report : undefined;
} finally {
  await svc.teardown();
}

if (report === undefined) process.exit();
console.log(JSON.stringify(report, null, 2));
