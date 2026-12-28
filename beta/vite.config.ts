import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { writeFileSync } from "fs";
import postcssRTLCSS from "postcss-rtlcss";

// Built files are committed: production has no build step (see README.md).
export default defineConfig({
  base: "/beta/",
  plugins: [react(),
    // What the app consists of, for offline mode (public/sw.js).
    { name: "file-list", writeBundle(o, b) { writeFileSync(o.dir + "/assets/files.json", JSON.stringify(Object.keys(b).filter((f) => f.startsWith("assets/")).map((f) => "/beta/" + f))); } }],
  // Arabic, Hebrew and Persian: every rule that knows left from right gets a mirrored twin. :where() adds no weight to it, so
  // the order of the rules decides as before, and the other languages see no difference.
  css: { postcss: { plugins: [postcssRTLCSS({ mode: "override", rtlPrefix: ':where([dir="rtl"])' })] } },
  build: { outDir: "../public/beta", emptyOutDir: true, assetsInlineLimit: 0, target: "es2022" },
  server: {
    port: 5180,
    // `npm run dev` against a local server (BACKEND=https://localhost:3999)
    proxy: Object.fromEntries(["/api", "/uploads", "/src", "/js", "/emoji", "/go", "/socket.io", "/vendor", "/ringtone.mp3", "/sw.js"].map((p) => [p, { target: process.env.BACKEND || "https://localhost:3999", secure: false, ws: p === "/socket.io" }])),
  },
});
