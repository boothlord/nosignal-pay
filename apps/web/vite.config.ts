import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  // GitHub Pages serves the app under /<repo>/; the deploy workflow sets BASE_PATH.
  base: process.env.BASE_PATH ?? "/",
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      // Precache everything the app needs so it opens and verifies vouchers with no network.
      workbox: { globPatterns: ["**/*.{js,css,html,svg,png,wasm,woff2}"], maximumFileSizeToCacheInBytes: 8 * 1024 * 1024 },
      manifest: {
        name: "NoSignal Pay",
        short_name: "NoSignal",
        description: "Offline, guaranteed stablecoin payments on Stellar.",
        theme_color: "#f6f4ee",
        background_color: "#f6f4ee",
        display: "standalone",
        icons: [{ src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" }],
      },
    }),
  ],
  // The Stellar SDK alone is most of the bundle; the app is precached for offline use anyway.
  build: { target: "es2022", sourcemap: true, chunkSizeWarningLimit: 1200 },
  server: { port: 5173 },
});
