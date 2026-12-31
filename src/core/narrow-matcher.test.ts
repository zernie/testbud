/** What a hook matcher meant for every MCP tool leaves out (#131, #1651). */
import * as fc from "fast-check";
import { expect, it } from "vitest";

import { joinedMcpNames } from "./mcp-names.js";
import { nameIn, type Spelling } from "./mcp-matcher.js";
import { narrowMatcherFinding } from "./narrow-matcher.js";

const spelling: Spelling = {
  prefix: "mcp__",
  separator: "__",
  names: joinedMcpNames("mcp__", "__"),
  servers: [],
};

const finding = (matcher: string, declared: readonly string[]) =>
  narrowMatcherFinding(matcher, new RegExp(matcher), { spelling, declared });

// Guards: "silently skips servers" said where every declared one is reached.
it.each(["mcp__\\w+__\\w+", "mcp__[^_]+__[^_]+"])(
  "%s is wide enough for a plain declared name",
  (matcher) => {
    expect(finding(matcher, ["good"])).toBeNull();
  },
);

it.each([
  ["mcp__\\w+__\\w+", "my-server"],
  ["mcp__[^_]+__[^_]+", "my_server"],
])(
  "%s misses the declared %s, and the pattern advised does not",
  (m, server) => {
    const found = finding(m, ["good", server]);
    expect(found?.kind).toBe("mcp-misses-declared");
    expect(found?.message).toContain(`"${server}"`);
    expect(found?.message).not.toContain('"good"');
    expect(nameIn(spelling, server, "tool")).toMatch(
      new RegExp(found?.suggestion ?? "^$"),
    );
  },
);

/** A server's name as people write one: words joined by `-`, `_` or a dot. */
const serverName = fc
  .array(fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{0,6}$/), {
    minLength: 1,
    maxLength: 3,
  })
  .chain((words) =>
    fc.constantFrom("-", "_", ".").map((joint) => words.join(joint)),
  );

/** What people write after `mcp__` for "any server, any tool", from wide to narrow. */
const anyServer = fc.constantFrom(
  ".*",
  ".+__.*",
  "[\\w-]+__.*",
  "\\w+__.*",
  "\\w+__\\w+",
  "[^_]+__[^_]+",
);

/** A pattern that leaves out the server it is given, on purpose: the way it does so. */
const leavingOut = fc.constantFrom(
  (name: string, rest: string) => `mcp__(?!${name}__)${rest}`,
  (name: string, rest: string) => `^mcp__(?!${name})${rest}$`,
  (name: string, rest: string) => `^(?!mcp__${name}__)mcp__${rest}`,
  (name: string, rest: string) => `mcp__(?!(?:${name}|other)__)${rest}`,
  (name: string, rest: string) => `mcp__(?=[^_])(?!${name}__)${rest}`,
);

// Guards: a warning about a server the author left out on purpose, however
// the exception is written and whatever the rest of the pattern can match.
it("a pattern with an exception in it is never a finding", async () => {
  await fc.assert(
    fc.property(serverName, anyServer, leavingOut, (name, rest, without) => {
      const matcher = without(name.replaceAll(".", "\\."), rest);
      expect(finding(matcher, [name, "public"])).toBeNull();
      expect(finding(matcher, [])).toBeNull();
    }),
  );
});

// Guards: a finding that is not true, or advice that does not help. The harness
// tries the pattern on the name, so the pattern itself is the judge.
it("names only servers the pattern misses, and advice reaches them all", async () => {
  await fc.assert(
    fc.property(serverName, anyServer, (name, rest) => {
      const matcher = `mcp__${rest}`;
      const reaches = new RegExp(matcher).test(nameIn(spelling, name, "tool"));
      const found = finding(matcher, [name]);
      expect(found === null).toBe(reaches);
      expect(nameIn(spelling, name, "tool")).toMatch(
        new RegExp(found?.suggestion ?? ""),
      );
    }),
  );
});

// Guards: a defect claimed of a server nobody declared.
it("with nothing declared, a miss is only advice", () => {
  expect(finding("mcp__\\w+__\\w+", [])?.kind).toBe("mcp-narrow");
});
