# One image for the three Compose services: `langflow` (the editor with the permit-langflow
# components and the flows), `setup` (python -m example.setup) and `jwks` (the test JWTs and their
# JWKS).
FROM ghcr.io/astral-sh/uv:0.13.14 AS uv

FROM python:3.13.18-slim-trixie
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/app/.venv \
    PATH=/app/.venv/bin:$PATH \
    PYTHONUNBUFFERED=1
WORKDIR /app
RUN useradd --create-home --uid 10001 app \
  && mkdir /data /jwks /jwt-key \
  && chown app:app /data /jwks /jwt-key
# uv checks every package against the hashes in uv.lock.
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --frozen --no-dev --no-install-project
COPY flows/ flows/
COPY example/ example/
USER app
ENV LANGFLOW_CONFIG_DIR=/data \
    LANGFLOW_DATABASE_URL=sqlite:////data/langflow.db \
    LANGFLOW_LOAD_FLOWS_PATH=/app/flows \
    LANGFLOW_HOST=0.0.0.0 \
    LANGFLOW_PORT=7860 \
    DO_NOT_TRACK=true
EXPOSE 7860
# `python -m permit_langflow` prints the installed package's components folder.
CMD ["sh", "-c", "LANGFLOW_COMPONENTS_PATH=\"$(python -m permit_langflow)\" exec langflow run"]
