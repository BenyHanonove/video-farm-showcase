import js from "@eslint/js";
import tseslint from "typescript-eslint";

const NO_CONSOLE_IN_CATCH_SELECTOR = {
  selector: "CatchClause CallExpression[callee.object.name='console']",
  message: "Do not use console.* in catch blocks; use logger.error(err).",
};

export const NO_UNKNOWN_ANY_SELECTORS = [
  {
    selector: "TSAnyKeyword",
    message: "Do not use 'any'. Use a concrete type (or 'unknown' only in catch blocks).",
  },
  {
    selector:
      "TSUnknownKeyword:not(CatchClause > Identifier.param > TSTypeAnnotation > TSUnknownKeyword)",
    message:
      "Do not use 'unknown' outside a catch clause parameter. Define an explicit type or JsonValue.",
  },
];

export default tseslint.config(
  {
    ignores: ["**/node_modules/**", "**/.sst/**", "**/dist/**", "**/.worktrees/**"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.js", "**/*.mjs"],
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
      },
    },
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "no-restricted-syntax": ["error", NO_CONSOLE_IN_CATCH_SELECTOR],
    },
  },
  {
    files: [
      "packages/shared/**/*.ts",
      "packages/runtime/**/*.ts",
      "packages/providers/**/*.ts",
      "services/channels/**/*.ts",
      "services/pitches/**/*.ts",
      "services/insights/**/*.ts",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        NO_CONSOLE_IN_CATCH_SELECTOR,
        ...NO_UNKNOWN_ANY_SELECTORS,
      ],
    },
  },
  {
    files: ["**/sst.config.ts"],
    rules: {
      "@typescript-eslint/triple-slash-reference": "off",
    },
  },
);
