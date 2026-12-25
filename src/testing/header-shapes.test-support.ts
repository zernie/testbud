/** The ways a markdown surface's header has been found written, one text each. */
const D =
  "description: Reviews a pull request for correctness bugs when asked.\n";
const BODY = "Read the diff, then say what is wrong with it.\n";
const withHeader = (lines: string): string => `---\n${lines}---\n${BODY}`;
const NAMED = withHeader(`name: a\n${D}`);

export const HEADER_SHAPES: Readonly<Record<string, string>> = {
  plain: NAMED,
  none: BODY,
  empty: withHeader(""),
  "hidden, true": withHeader(`name: a\n${D}disable-model-invocation: true\n`),
  "hidden, a string": withHeader(
    `name: a\n${D}disable-model-invocation: "true"\n`,
  ),
  "hidden, capitalized": withHeader(
    `name: a\n${D}disable-model-invocation: True\n`,
  ),
  "hidden, false": withHeader(`name: a\n${D}disable-model-invocation: false\n`),
  "hidden, in the body": `${NAMED}\ndisable-model-invocation: true\n`,
  "hidden, in a block no strict parser reads": withHeader(
    "name: a\ndescription: Reviews: a pull request for correctness bugs when asked.\ndisable-model-invocation: true\n",
  ),
  "hidden, in a dropped block": withHeader(
    `name: [ a\n${D}disable-model-invocation: true\n`,
  ),
  dropped: withHeader(`name: [ a\n${D}tools: Read\nallowed-tools: Read\n`),
  "after a comment": `<!-- c -->\n${NAMED}`,
  "dropped, after a comment": `<!-- c -->\n---\nname: [ a\n---\n${BODY}`,
  "no fence": `name: a\n${D}\n${BODY}`,
  "never closed": `---\nname: a\n${D}${BODY}`,
  "windows line ends": withHeader(
    `name: a\n${D}tools: Read, Grep\n`,
  ).replaceAll("\n", "\r\n"),
  "byte order mark": `\uFEFF${NAMED}`,
  "folded description": withHeader(
    "name: a\ndescription: >\n  Reviews a pull request\n  for correctness bugs when asked.\n",
  ),
  "a key given twice": withHeader(`name: a\nname: b\n${D}tools:\n\t- Read\n`),
};
