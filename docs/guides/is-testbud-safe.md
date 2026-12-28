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

| Command        | Runs                                                                                                                                                                                  | Writes in your repository                                                 | Sends                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `audit --json` | none of your code                                                                                                                                                                     | nothing                                                                   | nothing                                                                                    |
| `audit`        | none of your code; asks your own `git`, `npm` and `claude` where things are. At a terminal it opens the report in your browser, and asks before it starts your MCP servers or a model | a report, in `.testbud/`; if you answer no, that no, in `.testbudrc.json` | nothing, unless you say yes to a check that runs a model                                   |
| `lint`         | your linter configs, installed linters and `.spec.ts` files, like your own lint script                                                                                                | nothing                                                                   | nothing of its own                                                                         |
| `test`         | your test files, like any test runner. The hooks and scripts they test run in a sandbox, or are refused without one ([one exception](../safety.md#when-there-is-no-sandbox))          | what your tests write                                                     | nothing of its own ([on CI it may fetch from git or install the sandbox](../safety.md#ci)) |
| `init`         | your package manager, to add testbud                                                                                                                                                  | the files `init --dry-run` lists first                                    | nothing beyond the install                                                                 |
| `eval`         | a real model, through your own `claude`                                                                                                                                               | the saved result                                                          | what your agent sends when you use it yourself                                             |

testbud has no server, no account and no telemetry. The full tables, with every exception: [what a test can touch](../safety.md#what-each-entry-point-can-touch) and [what leaves your machine](../safety.md#does-testbud-send-my-code-anywhere).

## Is npx safe?

`npx` downloads a package from npm and runs it, with your permissions. That is as safe as the package, and the same is true of `npm install`. For testbud you can check:

- **Where it came from.** Each release is built on GitHub Actions and signed with [npm provenance](https://docs.npmjs.com/generating-provenance-statements), so npm shows the commit it was built from.
- **What installing runs.** Nothing: neither testbud nor its dependencies have an install script.
- **Which version you get.** `npx testbud@latest` asks npm for the newest one. To pin it, name a version, or let `init` add it to your `package.json` and lockfile.

`npm audit` lists three high findings for testbud. They are one problem: the sandbox library testbud uses brings an old `zod`, which can run out of memory on an oversized list. testbud's own copy is a fixed version. We are [tracking the update](https://github.com/zernie/testbud/issues/1155).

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

## What is not covered?

- testbud is provided as is, [without warranty](https://github.com/zernie/testbud/blob/main/LICENSE) (MIT).
- testbud is built and tested for macOS and Linux. On Windows, use WSL: outside it there is no sandbox, and nothing on this page has been checked.
- On macOS, a background process that a test starts can outlive the test.
- No outside company has audited the code.

Found a hole? [Report it privately](https://github.com/zernie/testbud/security/advisories/new). What counts and when you get an answer is in [SECURITY.md](https://github.com/zernie/testbud/blob/main/SECURITY.md).
