// Shared eslint flat-config base for su-tu (§15 CI lint).
// Minimal green base: ignores build outputs, no custom rules.
// Extend in apps via `import base from "@su-tu/eslint-config"`.
export default [
  {
    ignores: ["dist/**", "node_modules/**", "coverage/**", "*.tsbuildinfo"],
  },
];
