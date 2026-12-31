# Real-agent tests

testbud says what Claude Code, Codex, Copilot and Cursor do: which files they load, which hooks they run, which names they accept. Those programs change without telling us. A real-agent test starts the program and asks it.

```
src/**/<name>.real-agent.test.ts          the only place a test may start an agent
        │
        ├─ every pull request ........... one fixed version of claude and codex
        └─ every night, 21:17 UTC ....... the newest claude, codex, copilot, cursor-agent
                                              │
                                              └─ red → one issue, label nightly-sandbox-red
```

No test here calls a model or needs a key. Each one talks to an address where nothing listens, or to a server it starts itself, in a home folder of its own, on files it wrote.

## Where things are

| what                                      | where                                                    |
| ----------------------------------------- | -------------------------------------------------------- |
| the tests                                 | `src/**/*.real-agent.test.ts`                            |
| run them                                  | `npm run test:real-agent`                                |
| the nightly job                           | `real-agent-nightly` in `.github/workflows/platform.yml` |
| older test files that also start an agent | `test/real-agent/grandfathered.json`                     |
| the programs a unit test gets instead     | `test/no-agents.ts`                                      |
| the command that starts each agent        | `src/testing/agent-programs.test-support.ts`             |
| where each fact about an agent comes from | `facts.test-support.ts` in each adapter                  |
| what each agent answered when asked       | `src/adapters/<harness>/observed/`                       |

## Add one

Name the file `<name>.real-agent.test.ts` and gate the test with `testOnAgent(runtime)` from `src/testing/binaries.test-support.ts`. Nothing else has to be listed: pull requests and the nightly run both find it by its name.

A test that starts an agent anywhere else fails, on every machine:

- `testOnAgent` refuses to run in a file with another name.
- In every other unit test the names `claude`, `codex`, `copilot`, `cursor-agent` belong to a program that refuses, so a direct start or one through a shell fails too. A start by full path is not caught.

An agent that is not installed skips the test with its reason. In CI it fails the test, because `TESTBUD_REQUIRE_BINARIES` names the agents that must be there.

The files on the older list hold both kinds of test, and the nightly run runs them whole. CI refuses a new name on it (`scripts/check-older-agent-files-shrink.ts`), and [#1737](https://github.com/zernie/testbud/issues/1737) tracks splitting them.

## When the night is red

1. Open the issue labelled `nightly-sandbox-red`. It links the job that failed.
2. Install that newest version and run `npm run test:real-agent`.
3. If the agent changed, change what testbud says and its test, never the test alone.
4. If an answer on file changed, run `npx vitest run src/agent-facts.real-agent.test.ts -u`, read the diff, and change the adapter until `src/agent-facts.test.ts` is green.

The newest release of an agent is the one testbud follows.

## Facts about an agent

Each fact in a registered adapter's `dialect.ts`, `layout.ts` and `hook-protocol.ts` says where it comes from, in the `facts.test-support.ts` beside them: `observed` (the program was asked), `vendor-doc` (a page, with the day it was read) or `judgement` (testbud's own call). A fact that does not say so does not compile. The facts older than this rule are on a `grandfathered` list. CI refuses a new name on it (`scripts/check-old-facts-shrink.ts`), and [#1714](https://github.com/zernie/testbud/issues/1714) tracks proving the rest. An observed fact goes through four steps:

| step   | what happens                                                          | where                                          |
| ------ | --------------------------------------------------------------------- | ---------------------------------------------- |
| ask    | a probe starts the real program and puts one question to it           | `ask` in the adapter's `facts.test-support.ts` |
| record | the answer is a committed file                                        | `src/adapters/<harness>/observed/`             |
| state  | a person writes the fact, because a changed fact can change a grade   | the adapter's own files                        |
| hold   | a test that starts nothing compares the fact with the recorded answer | `src/agent-facts.test.ts`                      |

To prove a grandfathered fact, add a probe to `src/testing/agent-facts.test-support.ts` and an `ask` to each adapter, then replace its name on the list with `observed`. If the vendor publishes the fact as a list or a schema, read that before writing a probe. One thing is left to the reviewer: a probe that asks too little.

A fact nobody measured is left out of the dialect. A check that needs it says `unknown` and takes no points.

A test that a feature of testbud works with an agent is not a fact, and needs no source.
