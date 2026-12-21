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
RUN useradd --create-home --uid 10001 app
# uv checks every package against the hashes in uv.lock.
COPY pyproject.toml uv.lock .python-version ./
RUN uv sync --frozen --no-dev --no-install-project
COPY authorization.py server.py ./
USER app
EXPOSE 3001
CMD ["gunicorn", "--bind", "0.0.0.0:3001", "--workers", "2", "server:create_app_from_env()"]
