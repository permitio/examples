"""Run the Diagnoses Ingestion flow (`flows/diagnoses_ingestion.json`) once, in this process.

It first deletes the PGVector collection, so the store holds each diagnosis exactly once however
often it runs. lfx runs the same flow file Langflow shows, with the same components.

    uv run python -m example.ingest
"""

import asyncio
import json
import os
import sys

import psycopg
from lfx.graph.graph.base import Graph

from example import flows


def pgvector_url() -> str:
    """The `PGVECTOR_URL` the flow's PGVector component reads.

    Raises:
        ValueError: When it is not set.
    """
    url = os.environ.get(flows.PGVECTOR_URL_VARIABLE, '').strip()
    if not url:
        msg = f'Set {flows.PGVECTOR_URL_VARIABLE}, for example postgresql+psycopg://user@host/db.'
        raise ValueError(msg)
    return url


def delete_collection(url: str, collection: str = flows.COLLECTION) -> None:
    """Delete the collection and, by cascade, its embeddings. A missing table is fine."""
    with psycopg.connect(url.replace('postgresql+psycopg://', 'postgresql://', 1)) as conn:
        exists = conn.execute("SELECT to_regclass('langchain_pg_collection')").fetchone()
        if exists is None or exists[0] is None:
            return
        deleted = conn.execute(
            'DELETE FROM langchain_pg_collection WHERE name = %s', (collection,)
        ).rowcount
    print(f'deleted {deleted} collection named {collection!r}')


def count_records(url: str, collection: str = flows.COLLECTION) -> int:
    """How many records the collection holds."""
    with psycopg.connect(url.replace('postgresql+psycopg://', 'postgresql://', 1)) as conn:
        row = conn.execute(
            'SELECT count(*) FROM langchain_pg_embedding e '
            'JOIN langchain_pg_collection c ON e.collection_id = c.uuid WHERE c.name = %s',
            (collection,),
        ).fetchone()
    return 0 if row is None else int(row[0])


def load_ingestion_flow() -> Graph:
    """The ingestion flow as Langflow loads it from `flows/`."""
    flow = json.loads(flows.flow_path(flows.INGESTION).read_text(encoding='utf-8'))
    return Graph.from_payload(flow['data'], flow_id=flows.INGESTION.flow_id)


async def run_ingestion(graph: Graph) -> None:
    """Build every component of the flow, which stores the records."""
    async for _ in graph.async_start(fallback_to_env_vars=True):
        pass


def main() -> int:
    """Replace the collection with the flow's diagnoses."""
    try:
        url = pgvector_url()
    except ValueError as e:
        print(f'Ingestion failed: {e}', file=sys.stderr)
        return 1
    delete_collection(url)
    asyncio.run(run_ingestion(load_ingestion_flow()))
    stored, expected = count_records(url), len(flows.diagnosis_lines())
    if stored != expected:
        print(
            f'Ingestion failed: {flows.COLLECTION!r} holds {stored} records, not {expected}.',
            file=sys.stderr,
        )
        return 1
    print(f'stored {stored} diagnoses in {flows.COLLECTION!r}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
