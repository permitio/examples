# Builds the React app and serves it with `vite preview`. The setup service runs scripts/setup.ts
# from the same image, on Node 24, which runs TypeScript directly.
FROM node:24-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile
COPY . .
# The browser calls Supabase directly, so Vite builds its URL and key into the page.
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_KEY
RUN test -n "$VITE_SUPABASE_URL" && test -n "$VITE_SUPABASE_KEY" \
  || { echo 'Set VITE_SUPABASE_URL and VITE_SUPABASE_KEY (see .env.example).' >&2; exit 1; }
RUN pnpm run build
# vite preview bundles vite.config.ts into this folder before it starts.
RUN mkdir -p node_modules/.vite-temp && chown node:node node_modules/.vite-temp
USER node
EXPOSE 5173
CMD ["node_modules/.bin/vite", "preview", "--host", "0.0.0.0"]
