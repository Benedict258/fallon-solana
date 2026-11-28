import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  define: { global: "globalThis" },
  resolve: { alias: { buffer: "buffer/" } },
  server: { port: 5173, proxy: { "/api": "http://localhost:8787" } },
  preview: { port: 4173, proxy: { "/api": "http://localhost:8787" } },
  build: { outDir: "dist", chunkSizeWarningLimit: 4000 },
});
