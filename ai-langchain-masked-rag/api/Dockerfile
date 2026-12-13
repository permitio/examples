# Two images from one file: `app` (the API) and `setup` (Terraform, the seed and the matrix check).
# The build context is the example's root, so both images get data/ and terraform/.
FROM hashicorp/terraform:1.17.3 AS terraform
FROM ghcr.io/astral-sh/uv:0.13.14 AS uv

FROM python:3.13.18-slim-trixie AS base
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/srv/api/.venv \
    PATH=/srv/api/.venv/bin:$PATH \
    PYTHONUNBUFFERED=1
WORKDIR /srv/api
RUN useradd --create-home --uid 10001 app
# uv checks every package against the hashes in uv.lock, and langchain-permit against its commit.
# git is only for that git source (until langchain-permit 0.3.0 is on PyPI), so it is removed in
# the same layer.
COPY api/pyproject.toml api/uv.lock api/.python-version ./
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && uv sync --frozen --no-dev --no-install-project --no-cache \
  && apt-get purge -y --auto-remove git \
  && rm -rf /var/lib/apt/lists/*
COPY data/ /srv/data/
COPY api/app/ app/

FROM base AS app
USER app
EXPOSE 8000
CMD ["uvicorn", "app.main:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000"]

FROM base AS setup
COPY --from=terraform /bin/terraform /usr/local/bin/terraform
COPY api/e2e/expected_matrix.json e2e/
COPY --chown=app:app terraform/main.tf terraform/.terraform.lock.hcl /srv/terraform/
RUN mkdir /state && chown app:app /state
USER app
# Downloads the Permit provider at build time into a local mirror, which `terraform init` then
# installs from (checked against .terraform.lock.hcl), so setup does not need the registry.
RUN terraform -chdir=/srv/terraform providers mirror /home/app/terraform-providers \
  && printf 'provider_installation {\n  filesystem_mirror {\n    path = "%s"\n  }\n}\n' \
    /home/app/terraform-providers > /home/app/.terraformrc
ENV TERRAFORM_STATE_PATH=/state/terraform.tfstate
CMD ["python", "-m", "app.setup"]
