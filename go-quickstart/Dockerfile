# Two images from one file: `app` (the blog API) and `setup` (Terraform and the demo users). Both
# run as the distroless image's nonroot user, with no shell.
FROM golang:1.27.5-trixie AS build
ENV CGO_ENABLED=0 GOTOOLCHAIN=local
WORKDIR /src
# go mod download checks every module against go.sum.
COPY go.mod go.sum ./
RUN go mod download && go mod verify
COPY cmd/ cmd/
COPY internal/ internal/
RUN go build -trimpath -ldflags=-s -o /out/ ./cmd/...

# Downloads the Permit provider at build time into a local mirror, checked against
# .terraform.lock.hcl, so setup does not need the registry when it runs.
FROM hashicorp/terraform:1.17.3 AS terraform
COPY terraform/main.tf terraform/.terraform.lock.hcl /policy/
RUN terraform -chdir=/policy providers mirror /providers \
  && printf 'provider_installation {\n  filesystem_mirror {\n    path = "/providers"\n  }\n}\n' \
    > /terraformrc \
  && mkdir /state

FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5 AS app
COPY --from=build /out/server /usr/local/bin/server
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/server"]

FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5 AS setup
COPY --from=terraform /bin/terraform /usr/local/bin/terraform
COPY --from=terraform /providers /providers
COPY --from=terraform /terraformrc /etc/terraformrc
# The Compose file mounts the terraform-state volume here; the volume takes this owner.
COPY --from=terraform --chown=65532:65532 /state /state
COPY --from=build /out/setup /usr/local/bin/setup
WORKDIR /app
COPY --chown=65532:65532 terraform/main.tf terraform/.terraform.lock.hcl terraform/
# Compose logs are not a terminal: plain Terraform output, without colour codes or hints to
# run commands by hand.
ENV TF_CLI_ARGS=-no-color \
    TF_IN_AUTOMATION=1 \
    TF_CLI_CONFIG_FILE=/etc/terraformrc \
    TERRAFORM_DIR=/app/terraform \
    TERRAFORM_STATE_PATH=/state/terraform.tfstate
ENTRYPOINT ["/usr/local/bin/setup"]
