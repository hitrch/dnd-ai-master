// @ts-check
import { defineConfig, globalIgnores } from "eslint/config"
import tseslint from "typescript-eslint"

export default defineConfig(
  globalIgnores(["**/dist/", "**/node_modules/", "apps/server/src/api/database/migrations/"]),
  {
    files: ["**/*.ts"],
    extends: [tseslint.configs.base],
    rules: {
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
)
