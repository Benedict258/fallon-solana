import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { global: "globalThis" },
  resolve: { alias: { buffer: "buffer/", "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { port: 5173, proxy: { "/api": "http://localhost:8787" } },
  preview: { port: 4173, proxy: { "/api": process.env.FALLON_API_TARGET ? { target: process.env.FALLON_API_TARGET, changeOrigin: true, secure: true } : "http://localhost:8787" } },
  build: {
    outDir: "dist",
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("vite/preload-helper") || id.includes("commonjsHelpers")) return "react"; // keep shared helpers out of lazy chunks
          if (!id.includes("node_modules")) return;
          if (/@pollar|@simplewebauthn|[\\/]qr\.js[\\/]/.test(id)) return "pollar";
          if (/[\\/](buffer|base64-js|ieee754)[\\/]/.test(id)) return "buffer";
          if (/@solana|bn\.js|bs58|borsh|tweetnacl|@noble|superstruct|rpc-websockets|jayson|eventemitter3/.test(id)) return "solana";
          if (id.includes("@supabase")) return "supabase";
          if (id.includes("framer-motion") || id.includes("motion-dom") || id.includes("motion-utils")) return "motion";
          if (id.includes("@radix-ui") || id.includes("sonner") || id.includes("lucide-react")) return "ui";
          if (/[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) return "react";
        },
      },
    },
  },
});
