import asyncio
from logging.config import fileConfig

from alembic import context
from sqlalchemy.engine import Connection

from app.config import get_settings
from app.database import create_engine
from app.models import Base

# The `alembic` CLI takes its logging from alembic.ini; setup keeps its own.
if context.config.config_file_name is not None and context.config.attributes.get(
    "configure_logging", True
):
    fileConfig(context.config.config_file_name, disable_existing_loggers=False)


def _migrate(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=Base.metadata)
    with context.begin_transaction():
        context.run_migrations()


async def _migrate_online() -> None:
    engine = create_engine(get_settings().database_url)
    try:
        async with engine.connect() as connection:
            await connection.run_sync(_migrate)
    finally:
        await engine.dispose()


if context.is_offline_mode():
    raise SystemExit(
        "Offline migrations aren't set up: run `alembic upgrade head` against the database"
    )
asyncio.run(_migrate_online())
