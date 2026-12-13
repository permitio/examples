# The Firebase Auth emulator with the demo users (seed/). Auth needs no Java, so a Node image is
# enough. Never expose it outside your machine: it signs anyone in as any user.
FROM node:24-slim
WORKDIR /emulator
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod
COPY firebase.json .firebaserc ./
COPY seed seed
RUN chown -R node:node /emulator
USER node
EXPOSE 9099
CMD ["node_modules/.bin/firebase", "emulators:start", "--only", "auth", "--import", "seed"]
