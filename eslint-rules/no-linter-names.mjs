/**
 * An ESLint check on testbud' OWN source code: the domain (`src/core`) may not
 * spell the name of a built-in linter (`"eslint"`, `ruffConfig`, …). Registered
 * as `local/no-linter-names`.
 *
 * A linter is one adapter in `src/linters/`, handed to core as part of a
 * `LinterRegistry`. `boundaries/dependencies` stops core importing one; this
 * stops core branching on its name. The list is `LINTER_NAMES`
 * (`./fence-names.mjs`), held equal to `BUILTIN_LINTERS` by `fence-names.test.ts`.
 *
 * Same engine as `no-kit-names`, so a comment that says "eslint" is not a finding.
 */
import { foreignNamesRule } from "./no-foreign-names.mjs";

export default foreignNamesRule({
  description:
    "Forbid built-in linter names in src/core, in value AND type positions.",
  messages: {
    hardcoded:
      'Core must not spell the linter "{{name}}" ({{where}}). Put what it needs ' +
      "behind LinterAdapter (src/core/linter-adapter.ts), implement it in " +
      "src/linters/, and read it off the registry you were handed.",
    literal:
      '"{{text}}" belongs to {{name}} ({{where}}). Read it from its LinterAdapter instead.',
  },
});
