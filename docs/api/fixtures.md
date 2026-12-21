# `testbud/fixtures`

> **Beta.** Usable, but may change in a minor release; see [STABILITY.md](../../STABILITY.md).

The world a test runs against: fake command-line tools on `PATH` and disposable
services. Nothing here calls a model.

**For:** test authors who need a harness run to talk to something safe: a stubbed
`gh`, or a throwaway Postgres. This is setup, not assertion; the checks live in
[`testbud`](https://zernie.github.io/testbud/api/) and the runners in
[`testbud/eval`](eval.md).

Signatures are in the [generated API reference](https://zernie.github.io/testbud/api/).
Depth: [stubbing a CLI and disposable services](../evals.md#stubbing-a-cli-the-agent-calls-experimental_stub).

## Typical tasks

### Stub a CLI the agent calls

A stub answers per invocation, by rules over the argv. A request names its
stubs in `experimental_stubs`, and a call no rule answers loses that run.

```ts
import { defineEval } from "testbud/eval";
import { rate, summary } from "testbud/eval/score";
import { experimental_stub } from "testbud/fixtures";

const { rest } = experimental_stub;
const gh = experimental_stub("gh", [
  {
    argv: ["issue", "create", rest],
    reply: { kind: "always", stdout: "https://github.com/o/r/issues/9001\n" },
  },
]);
const filed = experimental_stub.called("gh", ["issue", "create", rest], {
  contains: ["o/r"],
});

export default defineEval({
  name: "files-the-issue",
  cases: () => [
    { prompt: "File this as an issue: init breaks in a Yarn PnP repo." },
  ],
  trials: 5,
  task: (c) => ({
    prompt: c.prompt,
    plugin: "./my-plugin",
    experimental_stubs: [gh],
  }),
  score: (run) => filed.eval(run).verdict === "pass",
  report: summary({ filed: rate() }),
});
```

The older, deprecated `runEval` shape takes the same stubs as `stubs`
([its reference](eval-legacy.md)). Move them to a request's
`experimental_stubs`.

### Check how often a stub was called

`experimental_stub.called` takes a `StubCalledBounds` (`min`, `max`, `contains`)
as its third argument and counts answered calls only. It reads a run's
`experimental_stubCalls` or an older trace's `stubCalls`; one that stubbed
nothing fails the check rather than count zero.

### Run a disposable service

Start it, use it, and tear it down in a `finally`. This starts a Docker
container and is the only isolation testbud provides, so run it somewhere
disposable. Read [the safety note](../evals.md#safety-read-this-before-running-r3) first.

```ts
import {
  experimental_startServices,
  experimental_dockerRuntime,
} from "testbud/fixtures";

const svc = await experimental_startServices(
  {
    db: {
      image: "postgres:16",
      env: { POSTGRES_PASSWORD: "test", POSTGRES_DB: "app" },
      port: 5432,
      ready: { exec: "pg_isready -U postgres -h 127.0.0.1 -d app" },
      seed: "psql -U postgres -d app -c 'create table users (id int)'",
    },
  },
  experimental_dockerRuntime,
);
try {
  console.log(svc.endpoints[0]); // host:port of the db
  console.log(
    svc.handles.db.exec("psql -U postgres -d app -tAc 'select 1'").stdout,
  );
} finally {
  await svc.teardown();
}
```

### Use a runtime other than Docker

Implement `ContainerRuntime` (`name`, `available`, `start`, `stop`) and pass it in
place of `experimental_dockerRuntime`. Each `start` returns a `ServiceHandle`.

## Exports

### Tool stubs

- `experimental_stub`: build a stub for a named command; its `.rest` token matches any further arguments and its `.called` makes a check that counts calls.
- `StubCalledBounds`: the bounds of `experimental_stub.called`: `min`, `max` and `contains`.

### Temp directories

- `makeTmpDir`: a temp directory whose two path spellings agree (macOS `/var` vs `/private/var`); build a fixture under it instead of `mkdtempSync(join(tmpdir(), …))`.
- `cleanupTmpDir`: remove a directory made by `makeTmpDir`.

### Disposable services

- `experimental_startServices`: start every service in a record on a runtime and return a session; the container lives for the whole run.
- `experimental_dockerRuntime`: the Docker backend of `ContainerRuntime`.
- `ContainerRuntime`: the port a backend implements: `name`, `available`, `start`, `stop`.
- `ServiceSpec`: one service: `image`, `env`, `port`, `ready`, `seed`, `reset`.
- `ServiceReady`: how to tell the service is up: a `tcp` port, a `log` pattern or an `exec` command.
- `ServiceReset`: when state resets, `"per-trial"` or `"per-arm"`.
- `ServiceHandle`: a running service: `host`, `port`, `url` and `exec` for running a command inside it.
- `ServiceSession`: the result of starting services: `endpoints`, `handles` and `teardown`.
