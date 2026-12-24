# Two images from one file: `app` (the blog API) and `setup` (the same program with Terraform). Both
# run as the non-root user of the image, with no shell.
FROM mcr.microsoft.com/dotnet/sdk:10.0.405-noble AS build
WORKDIR /src
# The locked restore checks every package against packages.lock.json.
COPY BlogApi.csproj packages.lock.json ./
RUN dotnet restore --locked-mode
COPY *.cs ./
RUN dotnet publish --no-restore --output /out -p:UseAppHost=false

# Downloads the Permit provider at build time into a local mirror, checked against
# .terraform.lock.hcl, so setup does not need the registry when it runs.
FROM hashicorp/terraform:1.17.3 AS terraform
COPY terraform/main.tf terraform/.terraform.lock.hcl /policy/
RUN terraform -chdir=/policy providers mirror /providers \
  && printf 'provider_installation {\n  filesystem_mirror {\n    path = "/providers"\n  }\n}\n' \
    > /terraformrc \
  && mkdir /state

FROM mcr.microsoft.com/dotnet/aspnet:10.0.16-noble-chiseled AS app
WORKDIR /app
COPY --from=build /out ./
EXPOSE 8080
ENTRYPOINT ["dotnet", "BlogApi.dll"]

FROM app AS setup
COPY --from=terraform /bin/terraform /usr/local/bin/terraform
COPY --from=terraform /providers /providers
COPY --from=terraform /terraformrc /etc/terraformrc
# The Compose file mounts the terraform-state volume here; the volume takes this owner.
COPY --from=terraform --chown=1654:1654 /state /state
COPY --chown=1654:1654 terraform/main.tf terraform/.terraform.lock.hcl terraform/
# Compose logs are not a terminal: plain Terraform output, without colour codes or hints to
# run commands by hand.
ENV TF_CLI_ARGS=-no-color \
    TF_IN_AUTOMATION=1 \
    TF_CLI_CONFIG_FILE=/etc/terraformrc \
    TERRAFORM_STATE_PATH=/state/terraform.tfstate
CMD ["setup"]
