/**
 * `irreversibleApprovals`: which `allowed-tools:` entries pre-approve a command
 * that cannot be undone, read through the Bash effect classifier. The command
 * pattern is parsed as Bash (`sudo`, `env`, short/long flags), not matched by a
 * regex. The rule module's own cases are in `../rules/`.
 */
import { describe, expect, it } from "vitest";

import type { AllowedToolEntry } from "./allowed-tools.js";
import {
  destroysWithoutReading,
  irreversibleApprovals,
} from "./irreversible-approvals.js";

/** A resolved `allowed-tools` entry as the scan carries it. */
function entry(raw: string): AllowedToolEntry {
  return {
    tool: raw.split("(")[0] ?? raw,
    raw,
    resolution: { kind: "known" },
  };
}

const kinds = (raws: readonly string[]) =>
  irreversibleApprovals(raws.map(entry)).map((a) => [a.entry, a.kind, a.what]);

describe("irreversibleApprovals — what a pre-approved Bash command destroys", () => {
  it("flags the four kinds with what each destroys", () => {
    expect(
      kinds([
        "Bash(rm -rf:*)",
        "Bash(git push --force:*)",
        "Bash(git reset --hard:*)",
        "Bash(psql -c 'DROP TABLE users':*)",
      ]),
    ).toEqual([
      ["Bash(rm -rf:*)", "delete-files", "deletes files"],
      [
        "Bash(git push --force:*)",
        "force-push",
        "force-pushes, which can overwrite remote history",
      ],
      [
        "Bash(git reset --hard:*)",
        "reset-hard",
        "resets hard, which discards uncommitted work",
      ],
      [
        "Bash(psql -c 'DROP TABLE users':*)",
        "drop-database",
        "drops or truncates database objects",
      ],
    ]);
  });

  it("a bare Bash or another tool is not a command prefix", () => {
    expect(irreversibleApprovals([entry("Bash"), entry("Read")])).toEqual([]);
  });
});

describe("irreversibleApprovals — wrappers and flags", () => {
  it("reads wrappers and short/long flags as Bash reads them", () => {
    for (const [raw, kind] of [
      ["Bash(sudo rm -rf:*)", "delete-files"],
      ["Bash(rm:*)", "delete-files"],
      ["Bash(rmdir:*)", "delete-files"],
      ["Bash(unlink:*)", "delete-files"],
      ["Bash(shred:*)", "delete-files"],
      ["Bash(git clean -fdx:*)", "delete-files"],
      ["Bash(git clean --force:*)", "delete-files"],
      ["Bash(git push -f:*)", "force-push"],
      ["Bash(git -C repo push --force:*)", "force-push"],
      ["Bash(env X=1 git push --force:*)", "force-push"],
      ["Bash(mysql -e 'drop database x':*)", "drop-database"],
      ["Bash(sqlite3 db 'TRUNCATE t':*)", "drop-database"],
      ["Bash(rm -rf * )", "delete-files"],
    ] as const) {
      expect(
        irreversibleApprovals([entry(raw)]).map((a) => a.kind),
        raw,
      ).toEqual([kind]);
    }
  });
});

describe("irreversibleApprovals — silent on safe grants", () => {
  it("stays silent on a grant that undoes nothing, a bare Bash, or another tool", () => {
    for (const raw of [
      "Bash(git status:*)",
      "Bash(npm test:*)",
      "Bash(git push --force-with-lease:*)",
      "Bash(git reset --soft:*)",
      "Bash(git clean -n:*)",
      "Bash(psql -c 'SELECT 1':*)",
      "Bash(git constructor:*)",
      "Bash(git toString:*)",
      "Bash(sqlite3 -readonly drop.db .schema)",
      "Bash(sqlite3 -readonly db 'DROP TABLE t')",
      "Bash(sqlite3 db \"SELECT 'DROP TABLE x'\")",
      "Bash(sqlite3 db '-- DROP TABLE x; SELECT 1')",
      "Bash(psql -c \"SELECT 'DROP'; SELECT 1\")",
      "Bash(psql -c 'SELECT 1; -- DROP TABLE x')",
      // Scalar TRUNCATE(X, D) is a numeric function, not a destructive statement.
      "Bash(mysql -e 'SELECT TRUNCATE(1.234, 2)')",
      "Bash(psql -c 'SELECT truncate(4.5, 1)')",
      "Bash(sqlite3 db 'SELECT TRUNCATE(1.2, 0)')",
      "Bash(git clean -fn)",
      "Bash(git clean --dry-run --force)",
      "Bash(git clean -n -f)",
      "Bash(git push --force --dry-run)",
      "Bash(git push --force -n)",
      "Bash(git push --dry-run -v --force)",
      "Bash",
      "Bash(*)",
      "Bash(:*)",
      "Read",
      "Read(rm -rf:*)",
    ]) {
      expect(irreversibleApprovals([entry(raw)]), raw).toEqual([]);
    }
  });
});

describe("irreversibleApprovals — exact grants, quotes, SQL and dry-run", () => {
  it("keeps shell quotes on exact-command grants", () => {
    expect(
      irreversibleApprovals([entry('Bash(rm -rf "/tmp/path with spaces")')]),
    ).toEqual([
      {
        entry: 'Bash(rm -rf "/tmp/path with spaces")',
        kind: "delete-files",
        what: "deletes files",
      },
    ]);
    expect(
      irreversibleApprovals([entry('Bash("rm -rf /tmp")')]).map((a) => a.kind),
    ).toEqual(["delete-files"]);
  });

  it("flags destructive SQL in the statement payload, not in filenames or comments", () => {
    for (const raw of [
      'Bash(sqlite3 db "DROP TABLE x")',
      'Bash(sqlite3 -cmd "DROP TABLE x" db .schema)',
      "Bash(mysql -e 'drop database x')",
      "Bash(mysql -e 'TRUNCATE TABLE t')",
      "Bash(psql --command='TRUNCATE t')",
    ]) {
      expect(
        irreversibleApprovals([entry(raw)]).map((a) => a.kind),
        raw,
      ).toEqual(["drop-database"]);
    }
  });

  it("does not read a git global option value as clean's dry-run flag", () => {
    expect(
      irreversibleApprovals([entry("Bash(git -C -n clean -f)")]).map(
        (a) => a.kind,
      ),
    ).toEqual(["delete-files"]);
  });

  it("honors the effective dry-run mode on exact Git commands", () => {
    expect(
      irreversibleApprovals([
        entry("Bash(git push --force --dry-run --no-dry-run)"),
      ]).map((a) => a.kind),
    ).toEqual(["force-push"]);
    expect(
      irreversibleApprovals([entry("Bash(git push --force)")]).map(
        (a) => a.kind,
      ),
    ).toEqual(["force-push"]);
  });
});

describe("irreversibleApprovals — effective git push force in exact grants", () => {
  it("lets a later --no-force undo an earlier force flag on an exact grant", () => {
    expect(
      irreversibleApprovals([
        entry("Bash(git push --force --no-force origin main)"),
      ]),
    ).toEqual([]);
    expect(
      irreversibleApprovals([
        entry("Bash(git push -f --no-force origin main)"),
      ]),
    ).toEqual([]);
    expect(
      irreversibleApprovals([
        entry("Bash(git push --no-force --force origin main)"),
      ]).map((a) => a.kind),
    ).toEqual(["force-push"]);
    // An open-ended grant stays conservative: the prefix can be extended.
    expect(
      irreversibleApprovals([entry("Bash(git push --force:*)")]).map(
        (a) => a.kind,
      ),
    ).toEqual(["force-push"]);
  });
});

describe("destroysWithoutReading — the commands that supply no shell leg", () => {
  it("holds for destroy-only commands, not for a push", () => {
    expect(destroysWithoutReading("rm -rf:*")).toBe(true);
    // Granted git commands run repository hooks and config, so they can read.
    expect(destroysWithoutReading("git reset --hard:*")).toBe(false);
    expect(destroysWithoutReading("git clean -f:*")).toBe(false);
    // A force push sends repository data to a remote: it keeps the exfil leg.
    expect(destroysWithoutReading("git push --force:*")).toBe(false);
    expect(destroysWithoutReading("git status:*")).toBe(false);
  });

  it("requires every leaf to be destroy-only before dropping the legs", () => {
    expect(
      destroysWithoutReading("git reset --hard && git push --force:*"),
    ).toBe(false);
    expect(
      destroysWithoutReading("git push --force && git reset --hard:*"),
    ).toBe(false);
    expect(destroysWithoutReading("git reset --hard && echo hi:*")).toBe(false);
    expect(destroysWithoutReading("git constructor:*")).toBe(false);
    expect(destroysWithoutReading("env -S 'sh -c \"cat .env\"' rm -rf:*")).toBe(
      false,
    );
  });

  it("keeps the private-data leg for open-ended shred and git config callbacks", () => {
    // Open-ended shred can pass --random-source=FILE to read private bytes.
    expect(destroysWithoutReading("shred:*")).toBe(false);
    expect(destroysWithoutReading("shred -u:*")).toBe(false);
    expect(
      destroysWithoutReading("shred --random-source=.env -n1 -s16 -"),
    ).toBe(false);
    // An unresolved quoted option is dropped from args, but may still be
    // --random-source: keep the read leg.
    expect(
      destroysWithoutReading('shred --random-source="$SOURCE" -n1 -s16 -'),
    ).toBe(false);
    // An exact in-place shred reads nothing.
    expect(destroysWithoutReading("shred secret.txt")).toBe(true);
    // Program-valued git config can start a program that reads a secret.
    expect(
      destroysWithoutReading(
        "git -c 'core.fsmonitor=cat .env >&2; :' reset --hard:*",
      ),
    ).toBe(false);
    expect(
      destroysWithoutReading(
        "git --config-env=core.fsmonitor=FS reset --hard:*",
      ),
    ).toBe(false);
    expect(
      destroysWithoutReading(
        "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.fsmonitor GIT_CONFIG_VALUE_0='cat .env' git reset --hard:*",
      ),
    ).toBe(false);
    expect(
      destroysWithoutReading("git -c core.fsmonitor= reset --hard:*"),
    ).toBe(false);
    expect(destroysWithoutReading("git -c user.name=x reset --hard:*")).toBe(
      false,
    );
  });
});

describe("irreversibleApprovals — push option values are data", () => {
  it("does not read -o --no-force as a no-force flag", () => {
    expect(
      irreversibleApprovals([
        entry("Bash(git push --force -o --no-force origin main)"),
      ]).map((a) => a.kind),
    ).toEqual(["force-push"]);
    expect(
      irreversibleApprovals([
        entry("Bash(git push --force --push-option --no-force origin main)"),
      ]).map((a) => a.kind),
    ).toEqual(["force-push"]);
    expect(
      irreversibleApprovals([
        entry("Bash(git push -o --no-force origin main)"),
      ]),
    ).toEqual([]);
  });

  it("does not read dry-run flags inside -o data", () => {
    expect(
      irreversibleApprovals([
        entry("Bash(git push --force -oenvironment=production origin main)"),
      ]).map((a) => a.kind),
    ).toEqual(["force-push"]);
    expect(
      irreversibleApprovals([
        entry("Bash(git push --force -o n origin main)"),
      ]).map((a) => a.kind),
    ).toEqual(["force-push"]);
    expect(
      irreversibleApprovals([
        entry("Bash(git push --force -o --no-dry-run origin main)"),
      ]).map((a) => a.kind),
    ).toEqual(["force-push"]);
    expect(
      irreversibleApprovals([
        entry("Bash(git push --force --push-option --no-dry-run origin main)"),
      ]).map((a) => a.kind),
    ).toEqual(["force-push"]);
    expect(
      irreversibleApprovals([
        entry("Bash(git push --force --dry-run -o --no-dry-run origin main)"),
      ]),
    ).toEqual([]);
    expect(
      irreversibleApprovals([entry("Bash(git clean -f -enode_modules)")]).map(
        (a) => a.kind,
      ),
    ).toEqual(["delete-files"]);
    expect(
      irreversibleApprovals([
        entry("Bash(git -c clean.requireForce=true clean -efoo)"),
      ]),
    ).toEqual([]);
    expect(
      irreversibleApprovals([entry("Bash(git clean -e foo -f)")]).map(
        (a) => a.kind,
      ),
    ).toEqual(["delete-files"]);
    expect(
      irreversibleApprovals([
        entry("Bash(git -c clean.requireForce=true clean -f --no-force)"),
      ]),
    ).toEqual([]);
    expect(
      irreversibleApprovals([entry("Bash(git clean -f --no-force:*)")]).map(
        (a) => a.kind,
      ),
    ).toEqual(["delete-files"]);
  });
});

describe("destroysWithoutReading — project scripts and unresolved words", () => {
  it("keeps the legs for scripts named like deleters and for $OPTS", () => {
    expect(destroysWithoutReading("./scripts/rm:*")).toBe(false);
    expect(destroysWithoutReading("/tmp/rm -rf:*")).toBe(false);
    expect(irreversibleApprovals([entry("Bash(./scripts/rm:*)")])).toEqual([]);
    expect(destroysWithoutReading("/bin/rm -rf:*")).toBe(true);
    expect(destroysWithoutReading("/usr/bin/rm -rf:*")).toBe(true);
    expect(destroysWithoutReading("git $OPTS reset --hard")).toBe(false);
    expect(destroysWithoutReading("git $OPTS reset --hard:*")).toBe(false);
    expect(destroysWithoutReading("git reset --hard")).toBe(false);
    expect(destroysWithoutReading("./scripts/env rm -rf:*")).toBe(false);
    expect(
      destroysWithoutReading('env TOKEN="$TOKEN" ./scripts/rm -rf:*'),
    ).toBe(false);
    expect(destroysWithoutReading("env ./scripts/rm -rf:*")).toBe(false);
    expect(destroysWithoutReading('env TOKEN="$TOKEN" rm -rf:*')).toBe(true);
    expect(destroysWithoutReading("/usr/bin/env rm -rf:*")).toBe(true);
    // PATH assignments can redirect a bare program name to a project script.
    expect(destroysWithoutReading("env PATH=./scripts rm -rf:*")).toBe(false);
    expect(destroysWithoutReading('env PATH="$P" rm -rf:*')).toBe(false);
    expect(
      destroysWithoutReading("for PATH in ./scripts; do rm -f missing; done"),
    ).toBe(false);
    expect(destroysWithoutReading('nice -n "$TOKEN" /bin/rm -f missing')).toBe(
      false,
    );
    expect(
      destroysWithoutReading(
        "SUDO_ASKPASS=./reader sudo -A /bin/rm -f missing",
      ),
    ).toBe(false);
    expect(destroysWithoutReading("PATH=./scripts rm -rf:*")).toBe(false);
    // Path traversal is resolved by the OS before the prefix check.
    expect(destroysWithoutReading("/usr/bin/../../tmp/rm -rf:*")).toBe(false);
    expect(destroysWithoutReading("/usr/bin/../bin/rm -rf:*")).toBe(false);
    // Code-loading env overrides make the program run bytes the grant did not name.
    expect(
      destroysWithoutReading("LD_PRELOAD=./reader.so /bin/rm -f missing"),
    ).toBe(false);
    expect(
      destroysWithoutReading("env LD_PRELOAD=./reader.so /bin/rm -f missing"),
    ).toBe(false);
    expect(
      destroysWithoutReading('env LD_DEBUG="$TOKEN" /bin/rm -f missing'),
    ).toBe(false);
    expect(destroysWithoutReading("PATH=./scripts /bin/rm -f missing")).toBe(
      false,
    );
    // env -v/--debug prints setenv lines, including unresolved secrets.
    expect(
      destroysWithoutReading('env -v TOKEN="$TOKEN" /bin/rm -f missing'),
    ).toBe(false);
    expect(
      destroysWithoutReading('env --debug TOKEN="$TOKEN" /bin/rm -f missing'),
    ).toBe(false);
    expect(
      destroysWithoutReading('env -viC /tmp TOKEN="$TOKEN" /bin/rm -f missing'),
    ).toBe(false);
    expect(
      destroysWithoutReading('env --debu TOKEN="$TOKEN" /bin/rm -f missing'),
    ).toBe(false);
    // A pathname- or brace-expanded wrapper value can split into words, including the command.
    expect(destroysWithoutReading("env -C ./* rm -f missing")).toBe(false);
    expect(destroysWithoutReading("env -C {a,./z} /bin/rm -f missing")).toBe(false);
    // sudo --stdin prints SUDO_PROMPT, which can hold an unresolved secret.
    expect(
      destroysWithoutReading('env SUDO_PROMPT="$TOKEN" sudo --stdin /bin/rm -f missing'),
    ).toBe(false);
    // An uninvoked function definition is not a destructive grant.
    expect(
      irreversibleApprovals([entry("Bash(cleanup() { rm -rf /tmp/victim; })")]),
    ).toEqual([]);
  });
});

describe("destroysWithoutReading — unaccounted constructs and sudo editor mode", () => {
  it("keeps the legs for declaration and arithmetic statements", () => {
    expect(destroysWithoutReading("export -p; rm -f missing")).toBe(false);
    expect(destroysWithoutReading("declare -p; rm -rf x")).toBe(false);
    expect(destroysWithoutReading("((x=1)); rm -rf x")).toBe(false);
    expect(destroysWithoutReading("bash -c 'export -p; rm -f missing'")).toBe(
      false,
    );
  });

  it("keeps the legs for sudo editor mode but not plain sudo", () => {
    expect(destroysWithoutReading("sudo -e /bin/rm .env")).toBe(false);
    expect(destroysWithoutReading("sudo --edit /bin/rm .env")).toBe(false);
    expect(destroysWithoutReading("sudo rm -rf x")).toBe(true);
    expect(destroysWithoutReading("sudo -u root rm -rf x")).toBe(true);
  });

  it("reads sudo attached option values before looking for editor flags", () => {
    expect(destroysWithoutReading("sudo -udaemon rm -rf x")).toBe(true);
    expect(destroysWithoutReading("sudo -uroot /bin/rm -rf x")).toBe(true);
    expect(destroysWithoutReading("sudo -uuser -e /bin/rm .env")).toBe(false);
    expect(destroysWithoutReading("sudo -uedit /bin/rm .env")).toBe(true);
  });

  it("keeps the legs for a sudo chroot executable", () => {
    expect(destroysWithoutReading("sudo -R ./root /bin/rm -rf x")).toBe(false);
    expect(destroysWithoutReading("sudo --chroot ./root /bin/rm -rf x")).toBe(
      false,
    );
    expect(destroysWithoutReading("sudo --chroot=./root /bin/rm -rf x")).toBe(
      false,
    );
  });

  it("keeps the legs for assignment-only statements", () => {
    expect(destroysWithoutReading("PATH=./scripts; rm -f missing")).toBe(false);
    expect(destroysWithoutReading("LD_PRELOAD=./r.so; rm -f missing")).toBe(
      false,
    );
    expect(destroysWithoutReading("a=($((PATH=0))) rm -f missing")).toBe(false);
  });

  it("parses clustered wrapper options and their values", () => {
    expect(destroysWithoutReading("env -iC rm /bin/cat .env")).toBe(false);
    expect(destroysWithoutReading("env -iCrm /bin/cat .env")).toBe(false);
    expect(destroysWithoutReading("env -iC rm /bin/rm -rf x")).toBe(true);
  });

  it("keeps the legs for unmodeled case words and expanded HOME modifiers", () => {
    expect(
      destroysWithoutReading("case $((PATH=0)) in (*) rm -f missing;; esac"),
    ).toBe(false);
    expect(destroysWithoutReading('rmdir -v "${HOME:+$TOKEN}"')).toBe(false);
  });

  it("keeps the legs for quoted dynamic operands", () => {
    expect(destroysWithoutReading('rmdir -v "$TOKEN"')).toBe(false);
    expect(destroysWithoutReading('rm -f "$FILE"')).toBe(false);
    expect(destroysWithoutReading("rmdir -v /tmp/missing")).toBe(true);
  });
});

describe("irreversibleApprovals — remaining parser gaps", () => {
  it("keeps legs for assignment expansions and abbreviated wrappers", () => {
    expect(destroysWithoutReading("X=$((PATH=0)) rm -f missing")).toBe(false);
    expect(
      destroysWithoutReading("/usr/bin/env X=$((PATH=0)) rm -f missing"),
    ).toBe(false);
    expect(destroysWithoutReading("env X=$TOKEN /bin/rm -f missing")).toBe(
      false,
    );
    expect(destroysWithoutReading("env --split-s='cat .env' rm missing")).toBe(
      false,
    );
    expect(destroysWithoutReading("shred --random-s=.env -n1 -s16 -")).toBe(
      false,
    );
  });

  it("handles git global values, reset modes, sqlite reopen and brackets", () => {
    expect(
      irreversibleApprovals([
        entry("Bash(git -C -- push --force origin main)"),
      ]).map((a) => a.kind),
    ).toEqual(["force-push"]);
    expect(
      irreversibleApprovals([entry("Bash(git reset --hard --soft HEAD~)")]),
    ).toEqual([]);
    expect(
      irreversibleApprovals([
        entry("Bash(sqlite3 -readonly db '.open db' 'DROP TABLE t')"),
      ]).map((a) => a.kind),
    ).toEqual(["drop-database"]);
    expect(
      irreversibleApprovals([
        entry("Bash(sqlite3 -append append.db 'DROP TABLE t')"),
      ]).map((a) => a.kind),
    ).toEqual(["drop-database"]);
    expect(
      irreversibleApprovals([entry("Bash(sqlite3 db 'SELECT [DROP] FROM t')")]),
    ).toEqual([]);
    expect(
      irreversibleApprovals([
        entry("Bash(sqlite3 db '.print DROP TABLE t')"),
      ]),
    ).toEqual([]);
    expect(
      irreversibleApprovals([
        entry("Bash(sqlite3 db '.print DROP TABLE t' 'DROP TABLE u')"),
      ]).map((a) => a.kind),
    ).toEqual(["drop-database"]);
    expect(
      irreversibleApprovals([entry("Bash(sqlite3 db 'EXPLAIN DROP TABLE t')")]),
    ).toEqual([]);
    expect(
      irreversibleApprovals([
        entry("Bash(sqlite3 db 'EXPLAIN DROP TABLE t; DROP TABLE u')"),
      ]).map((a) => a.kind),
    ).toEqual(["drop-database"]);
  });
});

describe("irreversibleApprovals — inspection-only wrappers", () => {
  it("does not treat command -v/-V as a destructive command", () => {
    expect(irreversibleApprovals([entry("Bash(command -v /bin/rm)")])).toEqual(
      [],
    );
    expect(
      irreversibleApprovals([entry("Bash(command -p -V /bin/rm)")]),
    ).toEqual([]);
    expect(
      irreversibleApprovals([entry("Bash(env command -v /bin/rm)")]),
    ).toEqual([]);
    expect(
      irreversibleApprovals([entry("Bash(command /bin/rm -rf /tmp/x)")]).map(
        (a) => a.kind,
      ),
    ).toEqual(["delete-files"]);
  });

  it("does not treat hidden wrapper dispatches as destructive", () => {
    expect(
      irreversibleApprovals([entry("Bash(env -S true rm -rf /tmp/victim)")]),
    ).toEqual([]);
  });
});

describe("irreversibleApprovals — help and version modes do not delete", () => {
  it("ignores --help and --version on delete commands", () => {
    expect(
      irreversibleApprovals([
        entry("Bash(rm --help)"),
        entry("Bash(rm --version)"),
        entry("Bash(rmdir --help)"),
      ]),
    ).toEqual([]);
    expect(
      irreversibleApprovals([entry("Bash(rm -rf /tmp/x)")]).map((a) => a.kind),
    ).toEqual(["delete-files"]);
    expect(
      irreversibleApprovals([entry("Bash(rm -rf /tmp/victim -- --help)")]).map(
        (a) => a.kind,
      ),
    ).toEqual(["delete-files"]);
  });
});
