FROM node:24-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile --prod
COPY src/ src/
COPY public/ public/
# The mock Stytch runs from the same image (the mock-stytch service in docker-compose.yml).
COPY mock/ mock/
USER node
EXPOSE 3000 3001
# Node runs the TypeScript sources directly: it strips the types.
CMD ["node", "src/index.ts"]
