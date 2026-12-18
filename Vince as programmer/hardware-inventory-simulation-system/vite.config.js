import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
export default defineConfig({
    // Relative base so built assets resolve correctly when loaded via file:// in packaged Electron builds.
    base: "./",
    plugins: [react()],
    // Pin to 127.0.0.1 so saved projects keep the same localStorage origin.
    server: {
        host: "127.0.0.1",
        port: 5173
    },
    resolve: {
        alias: {
            "@": path.resolve(__dirname, "src")
        }
    }
});
