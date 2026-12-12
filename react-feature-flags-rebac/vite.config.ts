import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** Builds the React app in `client/` into `dist/`, which the Express server serves. */
export default defineConfig({
  root: 'client',
  plugins: [react(), tailwindcss()],
  // `@/` is the client's source root.
  resolve: { alias: { '@': resolve(import.meta.dirname, 'client') } },
  build: { outDir: '../dist', emptyOutDir: true },
});
