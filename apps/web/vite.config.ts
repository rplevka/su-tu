import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const repoRoot = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const fsAllow = [repoRoot];
for (const relative of ["node_modules", "apps/web/node_modules"]) {
  try {
    fsAllow.push(fs.realpathSync(path.join(repoRoot, relative)));
  } catch {
    // optional dependency directories vary across install layouts
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    allowedHosts: ["su-tu.plevka.cz", "su-tu.lan.plevka.cz", "su-tu.lan", "nas.lan", "localhost"],
    fs: {
      allow: fsAllow,
    },
    headers: {
      "Content-Security-Policy": "upgrade-insecure-requests",
    },
    proxy: {
      "/api": {
        target: process.env.VITE_API_URL?.replace("/api/v1", "") ?? "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 4173,
    headers: {
      "Content-Security-Policy": "upgrade-insecure-requests",
    },
  },
});
