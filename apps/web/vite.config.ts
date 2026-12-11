import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    allowedHosts: ["su-tu.plevka.cz", "su-tu.lan.plevka.cz", "su-tu.lan", "nas.lan", "localhost"],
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
