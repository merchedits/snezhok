import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: process.env.VITE_BASE_PATH || "/",
  plugins: [react()],
  resolve: { dedupe: ["react", "react-dom"] },
  server: {
    port: 5174,
    proxy: {
      "/api": "http://localhost:3000",
      "/socket.io": { target: "http://localhost:3000", ws: true },
      "/chat/api": { target: "http://localhost:3000", rewrite: (path) => path.replace(/^\/chat/, "") },
      "/chat/socket.io": { target: "http://localhost:3000", ws: true, rewrite: (path) => path.replace(/^\/chat/, "") },
    },
  },
  build: {
    sourcemap: "hidden",
    target: "es2022",
    chunkSizeWarningLimit: 550,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return "react";
          if (/[\\/]node_modules[\\/](socket\.io-client|engine\.io-client|@socket\.io)[\\/]/.test(id)) return "realtime";
          if (/[\\/]node_modules[\\/]lucide-react[\\/]/.test(id)) return "icons";
          if (/[\\/]node_modules[\\/]zod[\\/]/.test(id)) return "validation";
          return undefined;
        },
      },
    },
  },
});
