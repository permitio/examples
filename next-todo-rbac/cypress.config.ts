import { defineConfig } from 'cypress';

export default defineConfig({
  e2e: {
    // `pnpm dev` or Docker Compose. `pnpm test:e2e` passes the URL of the server it starts.
    baseUrl: 'http://localhost:3000',
    video: false,
  },
});
