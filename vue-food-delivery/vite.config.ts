import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

// `pnpm dev:web` serves the UI on 5173 and passes /api to the server that `pnpm dev` runs.
const serverPort = process.env['PORT'] ?? '3000';

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { proxy: { '/api': `http://localhost:${serverPort}` } },
  build: {
    rolldownOptions: {
      output: {
        // PrimeVue and its theme are most of the bundle; chunks of their own keep each chunk under
        // Vite's 500 kB warning.
        codeSplitting: {
          groups: [
            { name: 'primevue-theme', test: /node_modules[\\/]@primeuix[\\/]/ },
            { name: 'primevue', test: /node_modules[\\/](primevue|@primevue)[\\/]/ },
          ],
        },
      },
    },
  },
});
