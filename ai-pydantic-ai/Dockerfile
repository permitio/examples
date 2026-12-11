# One image for both Compose services: `setup` (python -m example.config) and `agent`.
FROM ghcr.io/astral-sh/uv:0.13.12 AS uv

FROM python:3.13.18-slim-trixie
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
COPY example/ example/
USER app
CMD ["python", "-m", "example.main"]
