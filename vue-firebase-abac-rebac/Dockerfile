# Builds the Vue app, then runs the backend (the API and the built app) on Node 24 straight from
# TypeScript. The setup service runs setup/setup.ts from the same image. pnpm's caches stay in build
# cache mounts, out of the image; the browser libraries are devDependencies, bundled into dist/.
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=cache,id=pnpm-cache,target=/root/.cache/pnpm \
    --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm \
    pnpm install --frozen-lockfile
COPY . .
# The Firebase web config `pnpm build` bakes into the Vue app (see .env.example). Empty values use
# the Auth Emulator's demo project.
ARG VITE_FIREBASE_API_KEY=
ARG VITE_FIREBASE_AUTH_DOMAIN=
ARG VITE_FIREBASE_PROJECT_ID=
ARG VITE_FIREBASE_APP_ID=
ARG VITE_FIREBASE_AUTH_EMULATOR_URL=
RUN pnpm run build

FROM node:24-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=cache,id=pnpm-cache,target=/root/.cache/pnpm \
    --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm \
    pnpm install --frozen-lockfile --prod
COPY backend backend
COPY setup setup
COPY shared shared
COPY --from=build /app/dist dist
# The app keeps its meals, orders and riders' rides in /data (a Compose volume).
RUN mkdir /data && chown node:node /data
ENV NODE_ENV=production DATA_DIR=/data
USER node
EXPOSE 3000
CMD ["node", "backend/src/index.ts"]
