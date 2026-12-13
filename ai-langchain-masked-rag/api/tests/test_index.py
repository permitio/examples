import pytest
from fastapi.testclient import TestClient

from app.chat import merge
from app.index import RESOURCE_TYPES, build_index, passage_for
from app.records import Catalog
from app.redaction import FIELDS, LEVELS, render, to_passage
from tests.conftest import (
    PERSONAS,
    AppFactory,
    FakeEmbeddings,
    as_user,
    call_in_app,
    field_values,
    services_of,
)


async def test_each_collection_holds_every_record_at_its_level(catalog: Catalog):
    index = await build_index(catalog, FakeEmbeddings())
    for resource_type in RESOURCE_TYPES:
        records = catalog.products if resource_type == "product" else catalog.documents
        for level in LEVELS:
            stored = index.store(resource_type, level).get(include=["documents", "metadatas"])
            assert sorted(stored["ids"]) == sorted(records)
            for key, text, meta in zip(
                stored["ids"], stored["documents"], stored["metadatas"], strict=True
            ):
                assert meta == {"record_id": key, "resource_type": resource_type, "level": level}
                assert text == to_passage(render(records[key], level))
                for rule in FIELDS[resource_type]:
                    if level in rule.shown_at:
                        continue
                    for value in field_values(records[key], rule.name):
                        assert value not in text, (key, level, rule.name)


async def test_building_again_replaces_the_collections(catalog: Catalog):
    await build_index(catalog, FakeEmbeddings())
    index = await build_index(catalog, FakeEmbeddings())
    assert len(index.store("product", "full").get()["ids"]) == len(catalog.products)


@pytest.mark.parametrize("persona", PERSONAS)
@pytest.mark.parametrize("change", [None, "brief_shared_full"])
def test_pages_and_chat_retrieval_agree(
    make_client: AppFactory, catalog: Catalog, persona: str, change: str | None
):
    # More than any collection holds, so the search returns everything the user may see.
    client: TestClient = make_client(per_collection=20)
    if change:
        share = client.put(
            "/api/documents/humblerook-design-brief/shares/sefa",
            headers=as_user("odalys"),
            json={"level": "full"},
        )
        assert share.status_code == 200
    pages: set[tuple[str, str]] = set()
    for product in client.get("/api/products", headers=as_user(persona)).json():
        pages.add((product["key"], product["level"]))
    for key in catalog.documents:
        response = client.get(f"/api/documents/{key}", headers=as_user(persona))
        if response.status_code == 200:
            pages.add((key, response.json()["document"]["level"]))

    found = call_in_app(client, services_of(client).chat.retrieve, persona, "anything")
    best: dict[str, str] = {}
    for passage in found:
        key, level = passage.metadata["record_id"], passage.metadata["level"]
        if key not in best or LEVELS.index(level) < LEVELS.index(best[key]):
            best[key] = level
    assert set(best.items()) == pages
    assert pages, "every persona sees something"


def test_merge_keeps_the_highest_level_and_caps_the_count(catalog: Catalog):
    found = [passage_for(catalog.products["humblerook"], level) for level in reversed(LEVELS)]
    found += [passage_for(p, "name") for p in catalog.products.values()]
    merged = merge(found)
    assert len(merged) == 8
    assert merged[0].metadata == {
        "record_id": "humblerook",
        "resource_type": "product",
        "level": "full",
    }
    assert [p.metadata["record_id"] for p in merged].count("humblerook") == 1
