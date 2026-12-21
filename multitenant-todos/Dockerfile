# Builds the React client, then runs the server on the production dependencies only.
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile
COPY vite.config.ts tsconfig.json tsconfig.client.json ./
COPY client/ client/
RUN pnpm run build

FROM node:24-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile --prod
COPY src/ src/
COPY --from=build /app/dist/ dist/
# The SQLite database lives in /app/data, a volume in docker-compose.yml.
RUN mkdir data && chown node:node data
USER node
EXPOSE 3000
# Node runs the TypeScript sources directly: it strips the types.
CMD ["node", "src/index.ts"]
