# Builds the Vue app, then runs the server (the API and the built app) on Node 24 straight from
# TypeScript. The setup service runs setup/setup.ts from the same image.
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile
COPY . .
# The Firebase settings the Vue app is built with (see .env.example). Docker Compose passes them;
# unset, the app uses the Auth emulator at http://localhost:9099 with the demo project.
ARG VITE_FIREBASE_API_KEY VITE_FIREBASE_AUTH_DOMAIN VITE_FIREBASE_PROJECT_ID VITE_FIREBASE_APP_ID
ARG VITE_FIREBASE_AUTH_EMULATOR_URL
RUN pnpm run build

FROM node:24-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile --prod
COPY backend backend
COPY setup setup
COPY shared shared
COPY --from=build /app/dist dist
# The app keeps its meals and orders in /data (a Compose volume).
RUN mkdir /data && chown node:node /data
ENV NODE_ENV=production DATA_DIR=/data
USER node
EXPOSE 3000
CMD ["node", "backend/src/index.ts"]
