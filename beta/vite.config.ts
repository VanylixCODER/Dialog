import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { writeFileSync } from "fs";

// Built files are committed: production has no build step (see README.md).
export default defineConfig({
  base: "/beta/",
  plugins: [react(),
    // What the app consists of, for offline mode (public/sw.js).
    { name: "file-list", writeBundle(o, b) { writeFileSync(o.dir + "/assets/files.json", JSON.stringify(Object.keys(b).filter((f) => f.startsWith("assets/")).map((f) => "/beta/" + f))); } }],
  build: { outDir: "../public/beta", emptyOutDir: true, assetsInlineLimit: 0, target: "es2022" },
  server: {
    port: 5180,
    // `npm run dev` against a local server (BACKEND=https://localhost:3999)
    proxy: Object.fromEntries(["/api", "/uploads", "/src", "/js", "/go", "/socket.io", "/vendor", "/ringtone.mp3", "/sw.js"].map((p) => [p, { target: process.env.BACKEND || "https://localhost:3999", secure: false, ws: p === "/socket.io" }])),
  },
});
