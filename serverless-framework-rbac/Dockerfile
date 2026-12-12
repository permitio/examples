FROM node:24-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
# The dev dependencies hold osls (the `serverless` command) and serverless-offline, which run the
# functions locally. `serverless deploy` leaves dev dependencies out of the Lambda package.
RUN pnpm install --frozen-lockfile
COPY serverless.yml ./
COPY src/ src/
COPY scripts/ scripts/
USER node
EXPOSE 3000
CMD ["node_modules/.bin/serverless", "offline", "--host", "0.0.0.0"]
