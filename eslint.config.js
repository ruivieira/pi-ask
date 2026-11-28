import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

// Flat config. The extension is TypeScript executed by Pi's loader, and the
// tests are plain Node ESM, so both file kinds are linted with the same rules
// plus Node globals.
export default tseslint.config(
  { ignores: ["node_modules/**", "package-lock.json"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{js,mjs,cjs,ts}"],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "module",
      globals: { ...globals.node },
    },
  },
);
