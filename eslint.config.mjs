export default [
  {
    files: ["site/activity.js", "site/link-preview.js"],
    languageOptions: {
      globals: { AbortController: "readonly", HTMLElement: "readonly", document: "readonly", fetch: "readonly", window: "readonly" },
    },
    rules: {
      "no-undef": "error",
      "no-unused-vars": "error",
      "no-unreachable": "error",
      "no-fallthrough": "error",
      "prefer-const": "error",
    },
  },
];
