// @ts-check
import { defineConfig, globalIgnores } from "eslint/config"
import tseslint from "typescript-eslint"

export default defineConfig(
  globalIgnores(["**/dist/", "**/node_modules/", "apps/server/src/api/database/migrations/"]),
  {
    files: ["**/*.ts"],
    // Type-aware rules: catch what tsc misses (forgotten await, leaking `any`).
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      // `test`/`describe` from node:test return promises the runner awaits itself.
      "@typescript-eslint/no-floating-promises": [
        "error",
        {
          allowForKnownSafeCalls: [
            { from: "package", package: "node:test", name: ["test", "describe", "it", "suite"] },
          ],
        },
      ],
      // "_" marks a deliberately unused name (parameter, rest-sibling, caught error).
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
      // `never` in a template is the exhaustive-switch check: `${unreachable}`.
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNever: true }],
      // Private members have no "_" prefix (TS `private` already says it).
      "@typescript-eslint/naming-convention": [
        "error",
        {
          selector: "memberLike",
          modifiers: ["private"],
          format: null,
          leadingUnderscore: "forbid",
        },
        {
          selector: "memberLike",
          modifiers: ["protected"],
          format: null,
          leadingUnderscore: "forbid",
        },
      ],
    },
  },
  {
    files: ["**/*.test.ts"],
    rules: {
      // Tests read decorator metadata straight off `Class.prototype.method`.
      "@typescript-eslint/unbound-method": "off",
      // Fakes are `async` to match the async interfaces they replace.
      "@typescript-eslint/require-await": "off",
    },
  },
)
