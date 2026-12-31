import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const here = import.meta.dirname;
export default defineConfig({
  root: `${here}/src/web`,
  plugins: [react()],
  build: { outDir: `${here}/dist`, emptyOutDir: true, assetsInlineLimit: 0 },
});
