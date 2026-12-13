import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

import { apiDevMiddleware } from "./scripts/lib/dev-api";

export default defineConfig(({ mode }) => {
  // Vite exposes .env only through import.meta.env by default. The API runs in
  // the same Node process during development, so copy the server values into
  // process.env exactly as Netlify would. Existing values always win.
  const env = loadEnv(mode, process.cwd(), "");
  for (const [key, value] of Object.entries(env)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }

  return {
    plugins: [react(), apiDevMiddleware()],
    build: {
      target: "es2022",
      cssCodeSplit: true,
      assetsInlineLimit: 2048,
      reportCompressedSize: false,
    },
    server: {
      port: 5173,
      strictPort: false,
    },
  };
});
