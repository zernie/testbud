# skill-allowed-tools-irreversible

Flag a **SKILL.md `allowed-tools:` entry** that pre-approves, in advance, a
command that cannot be undone, such as `rm -rf`, `git push --force`,
`git reset --hard` or a SQL `DROP`. The field pre-approves the commands it
lists: while the skill is active they run without a permission prompt. A grant
narrowed to `Bash(rm -rf:*)` therefore lets the agent delete files with nobody
asked, and the `audit` report never said what it can destroy. The
[lethal-trifecta](lethal-trifecta.md) check does not name it, because `rm`
deletes and neither reads a secret nor sends data out.

The detector is `irreversibleApprovals` in
`src/core/irreversible-approvals.ts`, reading the approved command through the
Bash effect classifier in `src/core/bash-effects.ts` (wrappers, short and long
flags, quoting). It is shared by `lint` and `audit`.

## Experimental, off by default

This rule is in the **`experimental`** group: testbud ships it but has not
measured it as reliable enough to grade you on. So:

- `testbud lint` does not run it unless you turn it on;
- turned on (`--preset=experimental`, or `"extends": "testbud:experimental"`),
  it reports at `warn` and still exits 0;
- it **never counts toward the `audit` score**. Its findings print in the
  separate "Experimental: doesn't change your grade" block.

```json
{ "extends": "testbud:experimental" }
```

## What it flags

```yaml
# skills/cleanup/SKILL.md
allowed-tools: Bash(rm -rf:*), Bash(git push --force:*), Read
```

```
⚠ skills/cleanup/SKILL.md: cleanup: allowed-tools entry "Bash(rm -rf:*)" pre-approves a command that cannot be undone: it deletes files
⚠ skills/cleanup/SKILL.md: cleanup: allowed-tools entry "Bash(git push --force:*)" pre-approves a command that cannot be undone: it force-pushes, which can overwrite remote history
```

The kinds it reports:

- `rm`, `rmdir`, `unlink`, `shred`, and `git clean` with force (`-f`/`--force`): deletes files;
- `git push` with `--force`/`-f` (not `--force-with-lease`): overwrites remote history;
- `git reset --hard`: discards uncommitted work;
- `DROP` or `TRUNCATE` passed to `psql`, `mysql`, `mariadb` or `sqlite3`: drops database objects.

The pattern inside `Bash(…)` is read as the command prefix it approves
(`rm -rf:*` → `rm -rf`), then parsed to its leaves: `sudo rm -rf`,
`env X=1 git push -f`, `git -C repo push --force`, `-rf` and `--force` are all
read as Bash reads them.

## What it does not flag

- **a bare `Bash`** (no restriction): it approves everything, and
  [lethal-trifecta](lethal-trifecta.md) already names it;
- **a grant that names no irreversible command**, such as `Bash(git status:*)`
  or `Bash(npm test:*)`;
- **anything the classifier cannot read**: a miss is a false negative, never a
  false alarm.

## Scope

Skills, on a harness whose skills read `allowed-tools` (Claude Code). Codex
reads only `name` and `description`, so there the field does nothing and the
rule finds nothing.

## Cure

Drop the pre-approval, or narrow it so it no longer approves the destructive
command. The agent then asks before running it.

## See also

- [skill-allowed-tools-typo](skill-allowed-tools-typo.md): the same field, for a
  mistyped tool name.
- [lethal-trifecta](lethal-trifecta.md): the three-leg check for reading
  private data, taking in outside content and sending data out.
