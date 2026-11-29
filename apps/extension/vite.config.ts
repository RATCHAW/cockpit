import { fileURLToPath } from "node:url"

import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      input: {
        background: fileURLToPath(new URL("./src/background.ts", import.meta.url)),
        popup: fileURLToPath(new URL("./popup.html", import.meta.url)),
        blocked: fileURLToPath(new URL("./blocked.html", import.meta.url)),
      },
      output: {
        entryFileNames: (entry) =>
          entry.name === "background" ? "background.js" : "assets/[name]-[hash].js",
      },
    },
  },
})
