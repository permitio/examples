# Two images from one file: `app` (the web app) and `setup` (Terraform, which applies
# terraform/main.tf).
FROM node:24-slim AS app
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm install --frozen-lockfile --prod
COPY src/ src/
COPY data/ data/
COPY policies/ policies/
USER node
EXPOSE 3000
# Node runs the TypeScript sources directly: it strips the types.
CMD ["node", "src/server.ts"]

FROM hashicorp/terraform:1.17.3 AS setup
RUN adduser -D -u 10001 setup && mkdir -p /setup/terraform /state \
  && chown -R setup:setup /setup /state
WORKDIR /setup
COPY --chown=setup:setup terraform/main.tf terraform/.terraform.lock.hcl terraform/
COPY --chown=setup:setup setup/setup.sh ./
USER setup
# Downloads the Permit provider at build time into a local mirror, which `terraform init` then
# installs from (checked against .terraform.lock.hcl), so setup does not need the registry.
RUN terraform -chdir=terraform providers mirror /home/setup/terraform-providers \
  && printf 'provider_installation {\n  filesystem_mirror {\n    path = "%s"\n  }\n}\n' \
    /home/setup/terraform-providers > /home/setup/.terraformrc
# Compose logs are not a terminal: plain Terraform output, without colour codes or hints to run
# commands by hand.
ENV TF_CLI_ARGS=-no-color TF_IN_AUTOMATION=1
ENTRYPOINT ["/bin/sh", "/setup/setup.sh"]
