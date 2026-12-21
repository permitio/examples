FROM node:24-slim
WORKDIR /app
# The Prisma CLI's schema engine, which setup runs for `prisma db push`, links against OpenSSL.
RUN apt-get update \
  && apt-get install --yes --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
# permit-prisma with field masking, built from GitHub (tools/build-permit-prisma.sh).
COPY vendor/ vendor/
RUN pnpm install --frozen-lockfile --prod
COPY prisma.config.ts ./
COPY prisma/ prisma/
RUN pnpm run generate
COPY src/ src/
COPY public/ public/
USER node
ENV HOST=0.0.0.0
EXPOSE 3000
# Node runs the TypeScript sources directly: it strips the types.
CMD ["node", "src/index.ts"]
