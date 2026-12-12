# One image for both Compose services: `setup` (python -m scripts.setup_permit) and `app`.
FROM ghcr.io/astral-sh/uv:0.13.14 AS uv

# Builds the virtual environment. permit-mcp comes from its Git repository at the commit uv.lock
# pins, so this stage needs git; the final image doesn't.
FROM python:3.13.18-slim-trixie AS build
COPY --from=uv /uv /usr/local/bin/uv
RUN apt-get update \
    && apt-get install --yes --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/app/.venv
WORKDIR /app
# uv checks every package against the hashes in uv.lock.
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --frozen --no-dev --no-install-project

FROM python:3.13.18-slim-trixie
ENV PATH=/app/.venv/bin:$PATH \
    PYTHONUNBUFFERED=1
WORKDIR /app
RUN useradd --create-home --uid 10001 app \
    && mkdir /data \
    && chown app:app /data
COPY --from=build /app/.venv /app/.venv
COPY app/ app/
COPY scripts/ scripts/
COPY client.py ./
USER app
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
