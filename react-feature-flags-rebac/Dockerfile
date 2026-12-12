# Builds the React app, then runs the server (the API and the built app) on Node 24 straight from
# TypeScript, on the production dependencies only. The setup service runs setup/setup.ts from the
# same image.
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile
COPY vite.config.ts tsconfig.json tsconfig.client.json ./
COPY client/ client/
COPY shared/ shared/
RUN pnpm run build

FROM node:24-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile --prod
COPY server/ server/
COPY setup/ setup/
COPY shared/ shared/
COPY --from=build /app/dist/ dist/
ENV NODE_ENV=production
USER node
EXPOSE 3000
# Node runs the TypeScript sources directly: it strips the types.
CMD ["node", "server/index.ts"]
