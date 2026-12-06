import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { ChemicalVitePlugin } from "chemicaljs";

export default defineConfig({
  plugins: [svelte(), ChemicalVitePlugin()],
  server: {
    host: "0.0.0.0",
    port: 3000,
    strictPort: true,
    allowedHosts: [".manus.computer", ".manus.space", "localhost"],
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "credentialless",
    },
  },
  build: { outDir: "dist", target: "es2022" },
});
