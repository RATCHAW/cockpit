import react from "@cockpit/eslint-config/react"

export default [
  ...react,
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: { globals: { chrome: "readonly" } },
  },
  {
    files: ["src/popup.tsx", "src/blocked.tsx"],
    rules: { "react-refresh/only-export-components": "off" },
  },
]
