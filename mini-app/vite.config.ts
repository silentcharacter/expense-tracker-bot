import { defineConfig, loadEnv } from "vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** Open the API connection while the JS is still downloading. */
function preconnectApi(url: string | undefined): Plugin {
  return {
    name: "preconnect-api",
    transformIndexHtml: () =>
      url
        ? [{ tag: "link", attrs: { rel: "preconnect", href: url, crossorigin: true }, injectTo: "head-prepend" }]
        : [],
  };
}

export default defineConfig(({ mode }) => ({
  base: "./",
  plugins: [react(), preconnectApi(loadEnv(mode, ".").VITE_API_URL)],
  server: {
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      "/api": {
        target: "http://localhost:8090",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
  },
}));
