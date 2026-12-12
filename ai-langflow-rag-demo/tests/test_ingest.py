import pytest

from example import flows, ingest

URL = 'postgresql+psycopg://langflow@pgvector:5432/diagnoses'


@pytest.mark.parametrize('value', [None, '', '  '])
def test_main_without_pgvector_url_fails_with_a_hint(monkeypatch, capsys, value):
    if value is None:
        monkeypatch.delenv('PGVECTOR_URL', raising=False)
    else:
        monkeypatch.setenv('PGVECTOR_URL', value)

    assert ingest.main() == 1
    assert 'Set PGVECTOR_URL' in capsys.readouterr().err


@pytest.fixture
def steps(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """Replaces the database and the flow run; records the order of the steps."""
    done: list[str] = []
    monkeypatch.setenv('PGVECTOR_URL', URL)
    monkeypatch.setattr(ingest, 'delete_collection', lambda url: done.append(f'delete {url}'))
    monkeypatch.setattr(ingest, 'load_ingestion_flow', lambda: 'graph')

    async def run_ingestion(graph: object) -> None:
        done.append(f'run {graph}')

    monkeypatch.setattr(ingest, 'run_ingestion', run_ingestion)
    return done


def test_main_replaces_the_collection(monkeypatch, capsys, steps):
    monkeypatch.setattr(ingest, 'count_records', lambda url: len(flows.diagnosis_lines()))

    assert ingest.main() == 0
    assert steps == [f'delete {URL}', 'run graph']
    assert "stored 3 diagnoses in 'diagnoses'" in capsys.readouterr().out


def test_main_fails_when_the_collection_holds_another_count(monkeypatch, capsys, steps):
    monkeypatch.setattr(ingest, 'count_records', lambda url: 6)

    assert ingest.main() == 1
    assert "'diagnoses' holds 6 records, not 3" in capsys.readouterr().err


def test_the_ingestion_flow_loads():
    graph = ingest.load_ingestion_flow()

    assert {vertex.id for vertex in graph.vertices} == {
        'create_records',
        'ingest_embeddings',
        'ingest_store',
    }
