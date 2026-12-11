# Two images from one file: `app` (the API) and `setup` (Terraform, the migrations and the seed).
FROM hashicorp/terraform:1.17.3 AS terraform
FROM ghcr.io/astral-sh/uv:0.13.12 AS uv

FROM python:3.13.18-slim-trixie AS base
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/app/.venv \
    PATH=/app/.venv/bin:$PATH \
    PYTHONUNBUFFERED=1
WORKDIR /app
RUN useradd --create-home --uid 10001 app
# uv checks every package against the hashes in uv.lock.
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --frozen --no-dev --no-install-project
COPY app/ app/

FROM base AS app
USER app
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]

FROM base AS setup
COPY --from=terraform /bin/terraform /usr/local/bin/terraform
COPY alembic.ini ./
COPY migrations/ migrations/
COPY --chown=app:app terraform/main.tf terraform/.terraform.lock.hcl terraform/
RUN mkdir /state && chown app:app /state
USER app
# Downloads the Permit provider at build time into a local mirror, which `terraform init` then
# installs from (checked against .terraform.lock.hcl), so setup does not need the registry.
RUN terraform -chdir=terraform providers mirror /home/app/terraform-providers \
  && printf 'provider_installation {\n  filesystem_mirror {\n    path = "%s"\n  }\n}\n' \
    /home/app/terraform-providers > /home/app/.terraformrc
ENV TERRAFORM_STATE_PATH=/state/terraform.tfstate
CMD ["python", "-m", "app.setup"]
