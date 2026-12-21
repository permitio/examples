# Two images from one file: `app` (the Next.js server) and `setup` (the one-shot Permit setup).
FROM node:24-slim AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm run build

FROM node:24-slim AS app
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
# The volume with the signing key mounts here; a new volume takes this folder's owner.
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 3000
CMD ["node", "server.js"]

FROM deps AS setup
COPY --chown=node:node . .
RUN mkdir /data && chown node:node /data
USER node
CMD ["./node_modules/.bin/tsx", "scripts/setup.ts"]
