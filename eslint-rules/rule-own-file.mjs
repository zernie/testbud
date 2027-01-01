/**
 * `local/rule-own-file` — a product lint rule is defined in its own module,
 * `src/rules/<id>.ts`, and nowhere else.
 *
 * One sentence: only `src/rules/<id>.ts` may call `defineRule`, once, with
 * `id: "<id>"`, and the set (`src/rules/index.ts`) lists only names imported
 * from those modules.
 *
 * WHY (#390). `local/no-rule-ids` and `boundaries` keep generic code off a
 * rule, but nothing said where a NEW rule is written, and the set still held
 * rules as inline rows: the next one would be one more row.
 *
 * A stock `no-restricted-imports` on `defineRule` would refuse the import, but
 * not count the calls: the set's inline rows are grandfathered as a count in
 * `eslint-suppressions.json`, so each row has to be one finding.
 *
 * `role` is the file's place, and `eslint.config.mjs` assigns it: `module`
 * (`src/rules/<id>.ts`), `set` (`src/rules/index.ts`) or `elsewhere`.
 *
 * WHAT COUNTS AS `defineRule`: every use of a binding imported under that name,
 * whatever it is renamed to (scope analysis, so a namesake that shadows it does
 * not count), a member of a namespace import, and a re-export of it. A use that
 * is not a call (`const make = defineRule`) is a finding too, since the calls
 * made through it could not be seen.
 *
 * WHAT IT CANNOT SEE: a rule written as a plain object typed `RuleSpec`, with
 * no `defineRule`, and exported by a module the set imports; `await import()`
 * of core's module; and a list other than `RULES` handed to core.
 */
import path from "node:path";

const NAME = "defineRule";
const SET_LIST = "RULES";

/** The name a member key or a module specifier spells, if it is a fixed one. */
const keyName = (node, computed = false) => {
  if (node.type === "Literal") return node.value;
  return computed ? undefined : node.name;
};

/** The node under `as` and `satisfies`. */
const bare = (node) =>
  node?.type === "TSAsExpression" || node?.type === "TSSatisfiesExpression"
    ? bare(node.expression)
    : node;

/** The value a rule's spec object gives `id`, when it is a fixed string. */
function literalId(spec) {
  if (spec?.type !== "ObjectExpression") return undefined;
  const { properties } = spec;
  const at = properties.findLastIndex(
    (p) => p.type === "Property" && keyName(p.key, p.computed) === "id",
  );
  // A spread or a computed key after `id` can replace it.
  const replaced = properties
    .slice(at + 1)
    .some((p) => p.type !== "Property" || keyName(p.key, p.computed) == null);
  const value = at < 0 || replaced ? undefined : bare(properties[at].value);
  return typeof value?.value === "string" ? value.value : undefined;
}

/** Whether a namespace import's use reads `defineRule` out of it. */
function takesFromNamespace(identifier) {
  const { parent } = identifier;
  if (parent.type === "MemberExpression" && parent.object === identifier)
    return keyName(parent.property, parent.computed) === NAME;
  return (
    parent.type === "VariableDeclarator" &&
    parent.init === identifier &&
    parent.id.type === "ObjectPattern" &&
    parent.id.properties.some(
      (p) => p.type === "Property" && keyName(p.key, p.computed) === NAME,
    )
  );
}

/** @type {import("eslint").Rule.RuleModule} */
export default {
  meta: {
    type: "problem",
    docs: {
      description: "Forbid defining a lint rule outside its own module.",
    },
    schema: [
      {
        type: "object",
        properties: { role: { enum: ["module", "set", "elsewhere"] } },
        required: ["role"],
        additionalProperties: false,
      },
    ],
    messages: {
      outside:
        "A lint rule is defined in its own module: move this into src/rules/<id>.ts " +
        "and list the imported name in `RULES` (src/rules/index.ts).",
      second:
        "One module defines one rule: move this `defineRule` into its own src/rules/<id>.ts.",
      aliased:
        "Call `defineRule` directly: a use that is not a call hides the rules made through it.",
      id: 'Write the rule\'s id as the literal "{{file}}", the name of its file.',
      listed:
        "`RULES` lists names imported from rule modules (`./<id>.js`) and nothing " +
        "else: no inline rule, object, spread or local value.",
    },
  },
  create(context) {
    const { role } = context.options[0];
    const { sourceCode } = context;
    const file = path.basename(context.filename, ".ts");
    const reported = new Set();
    let defined = false;

    const report = (node, messageId) => {
      reported.add(node);
      context.report({ node, messageId, data: { file } });
    };

    /** One place that reads `defineRule`: a callee, or a value passed on. */
    function used(node) {
      const { parent } = node;
      const call =
        parent.type === "CallExpression" && parent.callee === node
          ? parent
          : undefined;
      if (role !== "module") return report(call ?? node, "outside");
      if (call === undefined) return report(node, "aliased");
      if (defined) return report(call, "second");
      defined = true;
      if (literalId(call.arguments[0]) !== file) report(call, "id");
    }

    function imported(specifier) {
      const namespace = specifier.type === "ImportNamespaceSpecifier";
      const named =
        specifier.type === "ImportSpecifier" &&
        keyName(specifier.imported) === NAME;
      if (!namespace && !named) return;
      const [variable] = sourceCode.getDeclaredVariables(specifier);
      for (const { identifier } of variable.references) {
        // `typeof defineRule` defines nothing.
        if (identifier.parent.type === "TSTypeQuery") continue;
        if (named) used(identifier);
        else if (takesFromNamespace(identifier))
          used(
            identifier.parent.type === "MemberExpression"
              ? identifier.parent
              : identifier,
          );
      }
    }

    /** Whether an element of the set's list is a name a rule module exports. */
    function fromModule(element) {
      if (element?.type !== "Identifier") return false;
      let scope = sourceCode.getScope(element);
      while (scope !== null && !scope.set.has(element.name))
        scope = scope.upper;
      const def = scope?.set.get(element.name)?.defs[0];
      return (
        def?.type === "ImportBinding" &&
        def.node.type !== "ImportNamespaceSpecifier" &&
        def.parent.source.value.startsWith("./")
      );
    }

    function checkList(declarator) {
      const list = bare(declarator.init);
      if (list?.type !== "ArrayExpression") return report(declarator, "listed");
      for (const element of list.elements)
        // An inline `defineRule(…)` is already one finding.
        if (!reported.has(element) && !fromModule(element))
          report(element ?? list, "listed");
    }

    const lists = [];
    return {
      ImportDeclaration(node) {
        node.specifiers.forEach(imported);
      },
      "ExportNamedDeclaration[source] > ExportSpecifier"(node) {
        if (keyName(node.local) === NAME) report(node, "outside");
      },
      VariableDeclarator(node) {
        if (role === "set" && node.id.name === SET_LIST) lists.push(node);
      },
      "Program:exit"() {
        lists.forEach(checkList);
      },
    };
  },
};
