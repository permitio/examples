import { reactRouter } from '@react-router/dev/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// `pnpm dev` serves the app on the same port as `pnpm start` and Docker Compose, so the permission
// service's APP_ORIGIN (CORS) is the same in every mode.
export default defineConfig({
  plugins: [tailwindcss(), reactRouter()],
  resolve: { tsconfigPaths: true },
  server: { port: Number(process.env['PORT'] || 3000), strictPort: true },
});
