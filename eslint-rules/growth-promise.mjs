// JavaScript, not TypeScript: eslint.config.mjs imports this file directly,
// and the Node versions package.json allows (>=22.12) do not all strip types.
/**
 * `local/growth-promise` — a doc comment that promises growth in a minor
 * release is kept by the add-only API gate, or it is not made.
 *
 * Two sentences. A declaration whose doc comment says kinds (states, reasons,
 * ways to end…) "may be added in a minor release" is a type alias listed in
 * `api-surface/open.json`, the list the gate reads. One that says FIELDS
 * "may be added in a minor release" is a sealed interface (a required
 * `"~unconstructible": never` member), the only object the gate lets gain a
 * required member.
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
 * A promise of fields on an unsealed interface, or on a type alias (the gate
 * reads an alias's whole text, so any new field changes it), is a promise the
 * gate refuses the same way.
 *
 * WHAT IT DOES NOT COVER. A promise worded another way ("may grow", "more to
 * come") is not seen. Whether the interface SHOULD be sealed (whether users
 * build one) is the gate's question (`scripts/lib/api-sealed.ts`), not this
 * rule's.
 *
 * Options: `{ open: string[] }`, every alias name the list holds, in any
 * report (the config reads `api-surface/open.json`).
 */

const PROMISE = /may be added\b[^.]*\bin a minor\b/i;
const FIELDS = /\bfields?\b[^.]*may be added\b[^.]*\bin a minor\b/i;

/**
 * The doc comment right above `node`, or above the export that holds it, as
 * one line of prose: a sentence a line break splits still reads whole.
 */
function docOf(sourceCode, node) {
  const target =
    node.parent?.type === "ExportNamedDeclaration" ? node.parent : node;
  const comments = sourceCode.getCommentsBefore(target);
  const last = comments.at(-1);
  return last?.type === "Block" && last.value.startsWith("*")
    ? last.value.replace(/\s*\n\s*\*?\s*/g, " ")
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
        "A doc comment promising new kinds in a minor release names an alias listed in api-surface/open.json; one promising new fields sits on a sealed interface",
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
      fieldsUnsealed:
        '{{name}} promises new fields in a minor release but is not sealed: add readonly "~unconstructible": never (only testbud may build it then), or drop the promise',
      fieldsNotInterface:
        "{{name}} promises new fields in a minor release, but only an interface can gain a member without changing its declaration: make it a sealed interface, or drop the promise",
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
    const fieldsPromised = (node) => {
      const doc = docOf(sourceCode, node);
      return doc !== undefined && FIELDS.test(doc);
    };
    const sealed = (node) =>
      node.body.body.some(
        (m) =>
          m.type === "TSPropertySignature" &&
          !m.optional &&
          m.key.type === "Literal" &&
          m.key.value === "~unconstructible",
      );
    const checkFields = (node) => {
      if (!fieldsPromised(node)) return;
      const data = { name: nameOf(node) };
      if (node.type !== "TSInterfaceDeclaration")
        context.report({ node, messageId: "fieldsNotInterface", data });
      else if (!sealed(node))
        context.report({ node, messageId: "fieldsUnsealed", data });
    };
    const check = (node) => {
      checkFields(node);
      if (!promised(node)) return;
      const name = nameOf(node);
      if (node.type !== "TSTypeAliasDeclaration")
        context.report({ node, messageId: "unnamed", data: { name } });
      else if (!open.has(name))
        context.report({ node, messageId: "unlisted", data: { name } });
    };
    return {
      TSTypeAliasDeclaration: check,
      TSInterfaceDeclaration: checkFields,
      TSPropertySignature: check,
      FunctionDeclaration: check,
      TSMethodSignature: check,
    };
  },
};

export default rule;
