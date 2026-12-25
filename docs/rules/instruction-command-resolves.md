# instruction-command-resolves

Flag a **command the agent is told to run** (in an instruction file, a skill or
a subagent) that names a package script, a make target or a project the
repository does not have. `CLAUDE.md` says "check with `` `pnpm run typecheck` ``";
the script was renamed to `check:types`; the agent runs the command, gets
`Missing script`, and carries on guessing. Same detector in `testbud lint` and
`testbud audit` (`deadCommands` in `src/core/command-resolves.ts`).

testbud **reads** the files the command depends on (`package.json`, the
Makefile, the project files). It never runs make, npm, a package manager or any
code of the repository.

## Experimental: off by default, never graded

This rule is in the **`experimental`** group: checks testbud ships but has not
measured as reliable enough to grade you on. That means:

- it is **off** unless you turn it on;
- turned on, it reports at **`warn`**, so `testbud lint` still exits 0;
- it **never counts toward the `audit` score**. Its findings appear in the
  **"Experimental: doesn't change your grade"** block, after the grade.

**Why it is experimental.** Whether a script or a target is declared is a fact.
Whether a code span is a command for **this** repository is not: a skill shipped
in a plugin describes commands for the project it is used in, and an example
names a script the reader is meant to have. Its precision is **not measured
yet**. The bar for leaving the experimental group is 90%.

**Turn it on for one run:**

```bash
npx testbud audit --preset=experimental
npx testbud lint --preset=experimental --harness=claude-code
```

**Turn it on for the repository**, the whole experimental group or this rule
alone:

```json
{ "extends": ["testbud:recommended", "testbud:experimental"] }
```

```json
{ "rules": { "instruction-command-resolves": "warn" } }
```

## What it flags

```
⚠ CLAUDE.md:3: pnpm run typecheck: runs `pnpm run typecheck`, but package.json declares no script "typecheck".
⚠ CLAUDE.md:4: bun run pr::comments: runs `bun run pr::comments`, but package.json declares no script "pr::comments". Did you mean pr:comments?
⚠ AGENTS.md:9: make deploy: runs `make deploy`, but Makefile has no target "deploy".
⚠ AGENTS.md:12: dotnet run: runs `dotnet run`, but there is no .csproj, .fsproj or .sln in samples/Hello.
```

| Command                                     | Reported when                                                                                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run x`, `pnpm run x`                   | no `package.json` at or above where it runs declares a script `x` (after a `cd`, only the nearest one counts)                                                       |
| `npm test`, `npm start`, `pnpm test`        | no `test` (or `start`) script; `npm start` with a `server.js` beside the manifest runs it, and is fine                                                              |
| `yarn run x`, `bun run x`                   | `x` is no script **and** is one edit from a script (two edits from eight characters): these runners fall back to a dependency's bin, which an audit cannot see      |
| bare `pnpm x`, `yarn x`, `bun x`            | the same typo test, and `x` is not the runner's own command (`pnpm install`, `bun test`) or a declared dependency                                                   |
| `make x`                                    | the Makefile in that directory has no target `x`, or, after a `cd` into it, there is no Makefile there at all                                                       |
| `dotnet run`, `dotnet build`, `dotnet test` | after a `cd` into it, no `--project` named, and no `.csproj`, `.fsproj`, `.vbproj`, `.sln` or `.slnx` in that directory                                             |
| `cargo <subcommand>`                        | after a `cd`, no `Cargo.toml` in that directory or above it. `cargo install`, `cargo new`, `cargo init` and other subcommands that need no manifest are not checked |

When a declared name is close, the message names it as a hint. It is a hint,
not a claim about what you meant.

## What it covers

**Which files.** The same files as
[`instruction-reference-resolves`](instruction-reference-resolves.md): the
instruction files the harness loads, each folder's own instruction file, and
every skill, subagent and command its layout recognises. The frontmatter is not
read.

**Which code.** The markdown parser decides:

- an inline code span: `` `pnpm run build` ``;
- a fenced block whose language is `sh`, `bash`, `shell` or `zsh`, every line;
- a `console` block or a block with no language, only its `$ ` lines (the rest
  is output).

A leading `$ ` prompt is removed. Each piece is parsed as shell by a real shell
parser; a piece that does not parse (`` `pnpm run <script>` ``, where `<` is a
redirection) is not a command and is skipped. Bold text and plain prose are
never read.

**Where it runs.** A literal `cd dir` before the command (`cd web && npm run
dev`, or `cd web` on an earlier line of the same block) moves it. The text names
no base for `dir`, so both the file's own folder and the repository root are
tried, and the command is reported only when it **fails from every one**.

**A folder the prose names.** A command no `cd` placed is also tried from the
folders the prose of its section names: every code span or link that is a
directory (or a file in one) under the nearest heading and the headings above
it, written before the command. "The docs app lives in `` `apps/docs/` ``" over a
block running `pnpm run embeddings` is clean when `apps/docs/package.json`
declares `embeddings`. Such a folder only ever clears a command: one that runs
it, or that cannot be judged there, is enough; one that lacks it reports
nothing new.

**A missing project file needs a `cd`.** No Makefile, no `Cargo.toml` or no
.NET project where a command runs is reported only when a literal `cd` names
that folder. Without one, the text usually means a folder it names in words
("run this from `docs/`") or the repository a shipped skill is used in, so
that folder is not judged. A missing target in a Makefile that is there, or a
missing script in a `package.json` that is there, is still reported.

**Cost.** Nothing of this runs while the rule is off. When it is on, each file
is parsed once, and each directory a command may run from is read once.

## What it does not report

| Shape                                 | Example                                                                                   | Why                                                            |
| ------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| A flag that moves the command         | `--filter`, `-F`, `-w`, `--workspace`, `workspace`, `--prefix`, `-C`, `--dir`, `-f`, `-r` | it runs somewhere this read does not follow                    |
| A placeholder                         | `make <target>`, `npm run $SCRIPT`, `make {x}`, `make TARGET`, `npm run ...`              | a slot for the reader to fill                                  |
| A `cd` that cannot be followed        | `cd "$REPO"`, `cd -`, `cd ~/x`, `cd /tmp`                                                 | the directory is a guess, so the commands after it are dropped |
| No `package.json` anywhere it may run | `npm run build` in a plugin repository with no manifest                                   | the command is for another project                             |
| No project file, and no `cd`          | `make coverage` in a skill whose folder has no Makefile, `cargo xtask` in a shipped skill | the folder is named in the prose, or is another repository     |
| A Makefile beyond a narrow read       | one with `include`, a pattern rule (`%.o: %.c`) or a computed target (`$(BIN):`)          | a target it pulls in would read as missing                     |
| A dependency's bin                    | `pnpm vitest`, `bun tsc`, `yarn run eslint`                                               | an audit has no `node_modules` to look in                      |
| Any other tool                        | `npx x`, `go test`, `pytest`                                                              | not checked yet                                                |

## What it cannot see

- **A script, target or project that is there from a base you did not mean** is
  reported clean: a command is dead only when every candidate directory fails.
- **The Makefile read is narrow**: `name:` rule lines only. Conditionals,
  `define` blocks and implicit rules (`make foo` built from `foo.c`) are not
  understood. A target hidden that way can be reported missing.
- **A command inside an `if`, a loop or a function** in a shell block is not
  read.
- **A shipped skill that tells a user to `cd app && make build` in their own
  project** is reported in a repository that has no `app/Makefile`.
- **A script only a folder named in plain words declares** ("in the docs app"
  before `pnpm run embeddings`), or in another section, is reported: only a
  folder written as a code span or a link, in the command's own section or the
  sections above it, is tried.
- **In the browser** (the testbud.dev demo) the rule reports nothing: the page
  fetches the harness files and the root `package.json`, not the Makefiles and
  manifests a command depends on.

## Opting out

The two markers `testbud` already reads:

```markdown
Then run `make release`. <!-- testbud:ignore -->
```

silences its line, and a `<!-- testbud:ignore-file -->` block silences the file.
`.testbudrc.json#exclude` drops a file from every check, this one included.
