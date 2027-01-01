import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The manifest tells the server which files the login page needs: only those are open to strangers.
const here = import.meta.dirname;
export default defineConfig({
  root: `${here}/src/web`,
  plugins: [react()],
  build: { outDir: `${here}/dist`, emptyOutDir: true, assetsInlineLimit: 0, manifest: true, rollupOptions: { input: [`${here}/src/web/index.html`, `${here}/src/web/login.html`] } },
});
