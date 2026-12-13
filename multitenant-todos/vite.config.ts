import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** Builds the React client in `client/` into `dist/`, which the Express server serves. */
export default defineConfig({
  root: 'client',
  plugins: [react()],
  // `@/` is the client's source root.
  resolve: { alias: { '@': resolve(import.meta.dirname, 'client') } },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    // One page, mostly MUI and the Auth0 SDK: about 220 kB gzipped, loaded once.
    chunkSizeWarningLimit: 1000,
  },
});
