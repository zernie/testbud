// JavaScript, not TypeScript: eslint.config.mjs imports this file directly,
// and the Node versions package.json allows (>=22.12) do not all strip types.
/**
 * `local/growth-promise` — a doc comment that promises new kinds in a minor
 * release is kept by the add-only API gate, or it is not made.
 *
 * One sentence: a declaration whose doc comment says kinds (states, reasons,
 * ways to end…) "may be added in a minor release" is a type alias listed in
 * `api-surface/open.json`, the list the gate reads.
 *
 * WHY. The gate refuses a new arm on any stable union it was not told may
 * grow, and the sentinel arm that makes growth safe for readers is only
 * required of a listed alias. A promise in prose with no list entry is a
 * promise the next release cannot keep without a breaking title: two
 * declarations once said "more kinds may be added" (an eval's `env`, a
 * driver's `costUsd`) while the gate would have refused exactly that. A
 * promise on an inline union (a property's type, a function's return) has no
 * name to list, so it is refused too: name the union and list it.
 *
 * WHAT IT DOES NOT COVER. A promise of new FIELDS ("fields may be added")
 * is about an object the gate lets gain members, a different question, not
 * checked here. A promise worded another way ("may grow", "more to come") is
 * not seen.
 *
 * Options: `{ open: string[] }`, every alias name the list holds, in any
 * report (the config reads `api-surface/open.json`).
 */

const PROMISE = /may be added in a minor\b/i;
const FIELDS = /\bfields?\b[^.]*may be added in a minor\b/i;

/** The doc comment right above `node`, or above the export that holds it. */
function docOf(sourceCode, node) {
  const target =
    node.parent?.type === "ExportNamedDeclaration" ? node.parent : node;
  const comments = sourceCode.getCommentsBefore(target);
  const last = comments.at(-1);
  return last?.type === "Block" && last.value.startsWith("*")
    ? last.value
    : undefined;
}

/** The name a finding uses for `node`. */
function nameOf(node) {
  if (node.id?.type === "Identifier") return node.id.name;
  if (node.key?.type === "Identifier") return node.key.name;
  if (node.key?.type === "Literal") return String(node.key.value);
  return "this declaration";
}

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A doc comment promising new kinds in a minor release names an alias listed in api-surface/open.json",
    },
    schema: [
      {
        type: "object",
        properties: { open: { type: "array", items: { type: "string" } } },
        required: ["open"],
        additionalProperties: false,
      },
    ],
    messages: {
      unlisted:
        '{{name}} promises new kinds in a minor release but is not listed in api-surface/open.json: list it (a breaking change, so the title needs "!") and give it the ~future arm, or drop the promise',
      unnamed:
        "{{name}} promises new kinds in a minor release on a union with no name: make it a named type alias, list that in api-surface/open.json and give it the ~future arm, or drop the promise",
    },
  },
  create(context) {
    const open = new Set(context.options[0]?.open ?? []);
    const sourceCode = context.sourceCode;
    const promised = (node) => {
      const doc = docOf(sourceCode, node);
      return doc !== undefined && PROMISE.test(doc) && !FIELDS.test(doc);
    };
    const check = (node) => {
      if (!promised(node)) return;
      const name = nameOf(node);
      if (node.type !== "TSTypeAliasDeclaration")
        context.report({ node, messageId: "unnamed", data: { name } });
      else if (!open.has(name))
        context.report({ node, messageId: "unlisted", data: { name } });
    };
    return {
      TSTypeAliasDeclaration: check,
      TSPropertySignature: check,
      FunctionDeclaration: check,
      TSMethodSignature: check,
    };
  },
};

export default rule;
