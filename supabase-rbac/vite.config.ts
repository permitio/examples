import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** Builds the React app in `src/` into `dist/`. `@/` is the app's source root. */
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': `${import.meta.dirname}/src` } },
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
});
