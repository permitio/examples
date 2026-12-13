# The Firebase Auth Emulator (docker-compose.yml's auth service): the Firebase CLI from the pinned
# emulator/pnpm-lock.yaml, on Node 24. The Auth Emulator needs no Java and no Google account.
FROM node:24-slim
WORKDIR /emulator
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=cache,id=pnpm-cache,target=/root/.cache/pnpm \
    --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm \
    pnpm install --frozen-lockfile --prod
COPY firebase.json ./
# The CLI writes its debug log to the working directory.
RUN chown node:node /emulator
USER node
ENV PATH=/emulator/node_modules/.bin:$PATH
EXPOSE 9099
CMD ["firebase", "emulators:start", "--only", "auth", "--project", "demo-food-delivery"]
