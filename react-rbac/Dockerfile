# Builds the React Router app, then runs it with react-router-serve on the production dependencies
# only. The permission service (server/) and the setup script (setup/) run from the same image, on
# Node 24 straight from TypeScript.
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm run build

FROM node:24-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile --prod
COPY app/data app/data
COPY app/permissions.ts app/permissions.ts
COPY server server
COPY setup setup
COPY --from=build /app/build build
ENV NODE_ENV=production
USER node
EXPOSE 3000 4000
CMD ["node_modules/.bin/react-router-serve", "./build/server/index.js"]
