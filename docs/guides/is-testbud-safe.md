---
title: "Is testbud safe to run? What it reads, runs and sends"
description: "What each testbud command reads, runs, writes and sends, how to run it on a repository you do not trust, and how to check it yourself in a minute."
---

# Is testbud safe to run?

On your own repository, yes: `npx testbud audit` reads your files, runs none of your repository's code, and sends nothing anywhere. The other commands run more, each for a reason, and this page lists what.

On a repository you do not trust, run it [from outside that repository](#what-about-a-repository-i-do-not-trust).

## What does a real run show?

We ran version 83.6.0 on a public repository, [obra/superpowers](https://github.com/obra/superpowers), and recorded what it asked the operating system to do (`strace` on Linux, 2026-12-27):

```text
testbud audit superpowers --json

programs started      0
connections opened    0
files written         0
result                A, 90/100
```

This is testbud itself, after `npx` has downloaded it from npm.

[A test](https://github.com/zernie/testbud/blob/main/src/audit-syscalls.test.ts) records the same three things. A change that breaks one of them cannot be merged.

## How can I check this myself?

Download testbud, then run the audit with the network switched off. It gives the same answer, and `git status` shows it wrote nothing.

On a Mac:

```bash
mkdir /tmp/look && cd /tmp/look
npx testbud@latest --version
sandbox-exec -p '(version 1)(allow default)(deny network*)' npx --offline testbud@latest audit /path/to/repo --json
git -C /path/to/repo status --short
```

On Linux:

```bash
mkdir /tmp/look && cd /tmp/look
npx testbud@latest --version
unshare -rn npx --offline testbud@latest audit /path/to/repo --json
git -C /path/to/repo status --short
```

Some Linux systems, Ubuntu 24.04 among them, may refuse `unshare` without root. That is the system's setting, not testbud's answer.

For the install, in any project that has testbud. npm marks each package that has an install script in the lockfile. If testbud is your only package, the second command prints nothing:

```bash
npm audit signatures
grep hasInstallScript package-lock.json
```

Or ask your agent: _"Read the testbud source on GitHub and tell me what `npx testbud audit` runs, writes and sends."_

## What does each command do?

| Command               | Runs                                                                                                                                                                                  | Writes in your repository                                                 | Sends                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `audit --json`        | none of your code                                                                                                                                                                     | nothing                                                                   | nothing                                                                                    |
| `audit`               | none of your code; asks your own `git`, `npm` and `claude` where things are. At a terminal it opens the report in your browser, and asks before it starts your MCP servers or a model | a report, in `.testbud/`; if you answer no, that no, in `.testbudrc.json` | nothing, unless you say yes to a check that runs a model                                   |
| `lint`                | your linter configs, installed linters and `.spec.ts` files, like your own lint script                                                                                                | nothing                                                                   | nothing of its own                                                                         |
| `test`                | your test files, like any test runner. The hooks and scripts they test run in a sandbox, or are refused without one ([one exception](../safety.md#when-there-is-no-sandbox))          | what your tests write                                                     | nothing of its own ([on CI it may fetch from git or install the sandbox](../safety.md#ci)) |
| `init`                | your package manager, to add testbud, your ESLint config, to list its rules, and any `.spec.ts` you already have. `init --ci-only` runs none of these                                 | the files `init --dry-run` lists first                                    | nothing beyond the install                                                                 |
| `eval`                | a real model, through your own `claude`                                                                                                                                               | the saved result                                                          | what your agent sends when you use it yourself                                             |
| the hooks `init` adds | in Claude Code, **your linter configs and `.spec.ts` files, with no sandbox**: after the agent edits one, and when a session starts. In Codex, none of your code                      | the files `compile` and `generate types` write                            | nothing of their own                                                                       |

**The hooks matter if your agent may edit files but not run commands.** Editing a linter config or a `.spec.ts` then runs that file, without asking you. To leave the hooks out, run `npx testbud init --no-plugin`. [What each hook does](../install.md#what-the-hooks-cost-per-call).

On GitHub, the Action's comment and job summary show your scores as images from `img.shields.io`. Each image's address holds a score's name and number, not your repository's name or code. `comment: false` and `audit-summary: false` turn them off.

testbud has no server, no account and no telemetry. The full tables, with every exception: [what a test can touch](../safety.md#what-each-entry-point-can-touch) and [what leaves your machine](../safety.md#does-testbud-send-my-code-anywhere).

## What do I send my security team?

Ask for the smallest thing first. Put in the version you checked:

```text
Please approve one command: npx testbud@<version> audit --json

- npx downloads testbud from npm. Everything below is true from then on.
- It reads the repository and prints a grade for our Claude Code setup.
- It runs none of our code, starts no other program, sends nothing and writes nothing.
- It needs no account, no API key and no admin rights.
- It is open source (MIT). Each release is signed and shows the commit it was built from.

How to check this in a minute: https://testbud.dev/guides/is-testbud-safe/
Everything else testbud can do (hooks, evals, CI) is a separate request.
```

## Is npx safe?

`npx` downloads a package from npm and runs it, with your permissions. That is as safe as the package, and the same is true of `npm install`. For testbud you can check:

- **Where it came from.** Each release is built on GitHub Actions and signed with [npm provenance](https://docs.npmjs.com/generating-provenance-statements), so npm shows the commit it was built from.
- **How the project is run.** testbud answers the [OpenSSF Best Practices questionnaire](https://www.bestpractices.dev/projects/18916) in public. The answers are our own, and each one says why.
- **What installing runs.** Nothing: neither testbud nor its dependencies have an install script.
- **Who is behind it.** One person maintains testbud, the author of a [peer-reviewed study](https://doi.org/10.1145/3843282.3844423) that used testbud's benchmark. [How to report a problem, and how fast to expect an answer](https://github.com/zernie/testbud/blob/main/SECURITY.md).
- **Which version you get.** `npx testbud@latest` asks npm for the newest one. To pin it, name a version, or let `init` add it to your `package.json` and lockfile.

`npm audit` lists three high findings for testbud. They are one problem: the sandbox library testbud uses, Anthropic's own [`@anthropic-ai/sandbox-runtime`](https://www.npmjs.com/package/@anthropic-ai/sandbox-runtime), brings an old `zod`, which can run out of memory on an oversized list. Installing that library alone reports the same `zod` problem. That copy reads one thing: the sandbox settings testbud writes for your own tests. `audit` never loads it, and testbud's own copy is a fixed version. The newest sandbox library, 0.0.84, still asks for the old `zod`, so there is no update to install yet. We are [tracking it](https://github.com/zernie/testbud/issues/1155).

## What is pinned, and what moves?

"Pinned" means it names one exact version, so what you reviewed is what runs.

| Part                                                         | Version                                                                                                                                                     | Why                                                                                                                                                                                                                | To pin it yourself                                                        |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| The `audit-harness` skill                                    | Pinned. It runs your project's own testbud, or downloads the exact version written in the skill                                                             | A plugin reviewed at one commit must not run something newer                                                                                                                                                       | Nothing to do                                                             |
| The plugin's hooks                                           | The testbud your repository installed. They download nothing                                                                                                | Your lockfile decides                                                                                                                                                                                              | Nothing to do                                                             |
| The workflow `init` writes                                   | testbud is pinned to a commit. The agent your tests run and `corepack` are each one exact version. GitHub's own actions and `setup-bun` are tags            | It runs in your CI                                                                                                                                                                                                 | Put a commit after the `@` of each `uses:`                                |
| The skills `init` installs for Codex on your machine         | Pinned to the release you ran. Codex installs them with its own `codex plugin` commands. `init` does this only when it cannot link them into the repository | It runs without asking                                                                                                                                                                                             | Nothing to do                                                             |
| The plugin itself                                            | Moves. Its files carry no `version` field, on purpose                                                                                                       | Claude Code updates a plugin only when that number changes. We had one, nobody raised it, and [every install stayed on 4.0.1](https://github.com/zernie/testbud/issues/581). Without it, the version is the commit | Name a release: `claude plugin marketplace add zernie/testbud@v83.8.20`   |
| `zernie/testbud@v1` in the docs                              | Moves to each new release                                                                                                                                   | A copied example keeps getting fixes                                                                                                                                                                               | A commit, as `init` does: [how](../github-action.md#versioning)           |
| The `claude` program the Action installs for `command: test` | The newest, and only when the runner has none                                                                                                               | It is Anthropic's program, and an old one misses its fixes                                                                                                                                                         | Install `@anthropic-ai/claude-code@<version>` in a step before the Action |

## What about a repository I do not trust?

Do not run `npx` inside it, for testbud or for any other tool. `npx` reads the npm settings and installed packages of the folder you are in, so that folder can change what runs before the tool starts.

Two ways that avoid it:

- **In the browser.** Type a public repository at [testbud.dev](https://testbud.dev/#try). Nothing is installed.
- **From an empty folder outside it.** Give the path as the argument:

  ```bash
  mkdir /tmp/look && cd /tmp/look
  npx testbud@latest audit /path/to/repo --json
  ```

Do not run `lint`, `test`, `init` or `eval` on it. `lint` loads the repository's linter configs, which are programs.

A repository's own `.git/config` can name programs too, and git starts them by itself. testbud's own git calls start none of them, in any command, except git-lfs in its standard setup: [how, and what that changes](../safety.md#git-in-a-repository-you-did-not-write).

## What is not covered?

- testbud is provided as is, [without warranty](https://github.com/zernie/testbud/blob/main/LICENSE) (MIT).
- testbud is built and tested for macOS and Linux. On Windows, use WSL: outside it there is no sandbox, and nothing on this page has been checked.
- On macOS, a background process that a test starts can outlive the test.
- No outside company has audited the code.

Found a hole? [Report it privately](https://github.com/zernie/testbud/security/advisories/new). What counts and when you get an answer is in [SECURITY.md](https://github.com/zernie/testbud/blob/main/SECURITY.md).
