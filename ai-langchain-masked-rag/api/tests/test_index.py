import pytest
from fastapi.testclient import TestClient
from langchain_core.documents import Document as Passage
from langchain_core.structured_query import (
    Comparator,
    Comparison,
    Operation,
    Operator,
    StructuredQuery,
)

from app.chat import merge
from app.index import RESOURCE_TYPES, PassageFilterTranslator, build_index, passage_for, record_in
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


async def test_each_store_holds_every_record_at_its_level(catalog: Catalog):
    index = await build_index(catalog, FakeEmbeddings())
    for resource_type in RESOURCE_TYPES:
        records = catalog.products if resource_type == "product" else catalog.documents
        for level in LEVELS:
            store = index.store(resource_type, level)
            assert sorted(store.store) == sorted(records)
            for passage in store.get_by_ids(list(records)):
                key = passage.id
                assert key is not None
                assert passage.metadata == {
                    "record_id": key,
                    "resource_type": resource_type,
                    "level": level,
                }
                assert passage.page_content == to_passage(render(records[key], level))
                for rule in FIELDS[resource_type]:
                    if level in rule.shown_at:
                        continue
                    for value in field_values(records[key], rule.name):
                        assert value not in passage.page_content, (key, level, rule.name)


def _passage(name: str) -> Passage:
    return Passage(page_content="", metadata={"record_id": name, "level": "full"})


PASSAGES = [_passage("a"), _passage("b"), _passage("c")]


def _in(*keys: str) -> Comparison:
    return Comparison(comparator=Comparator.IN, attribute="record_id", value=list(keys))


def _eq(attribute: str, value: str) -> Comparison:
    return Comparison(comparator=Comparator.EQ, attribute=attribute, value=value)


@pytest.mark.parametrize(
    ("directive", "kept"),
    [
        (_in("a", "c"), ["a", "c"]),
        (_in(), []),
        (_eq("record_id", "b"), ["b"]),
        (_eq("missing", "b"), []),
        (Operation(operator=Operator.AND, arguments=[_in("a", "b"), _eq("record_id", "b")]), ["b"]),
        (Operation(operator=Operator.AND, arguments=[_in("a"), _eq("level", "masked")]), []),
        (Operation(operator=Operator.OR, arguments=[_eq("record_id", "a"), _in("c")]), ["a", "c"]),
    ],
    ids=["in", "in_nothing", "eq", "eq_missing_field", "and", "and_one_fails", "or"],
)
def test_translator_keeps_exactly_the_matching_passages(directive, kept):
    query, kwargs = PassageFilterTranslator().visit_structured_query(
        StructuredQuery(query="q", filter=directive, limit=None)
    )
    assert query == "q"
    assert [p.metadata["record_id"] for p in PASSAGES if kwargs["filter"](p)] == kept


def test_translator_without_a_filter_adds_no_search_argument():
    query = StructuredQuery(query="q", filter=None, limit=None)
    assert PassageFilterTranslator().visit_structured_query(query) == ("q", {})


@pytest.mark.parametrize(
    "directive",
    [
        Comparison(comparator=Comparator.NE, attribute="record_id", value="a"),
        Operation(operator=Operator.NOT, arguments=[_in("a")]),
    ],
    ids=["comparator", "operator"],
)
def test_translator_refuses_what_it_does_not_support(directive):
    query = StructuredQuery(query="q", filter=directive, limit=None)
    with pytest.raises(ValueError, match="disallowed"):
        PassageFilterTranslator().visit_structured_query(query)


async def test_search_ranks_only_within_the_filter(catalog: Catalog):
    index = await build_index(catalog, FakeEmbeddings())
    keys = list(catalog.products)[:2]
    found = await index.store("product", "full").asimilarity_search(
        "anything", k=len(catalog.products), filter=record_in(keys)
    )
    assert sorted(p.metadata["record_id"] for p in found) == sorted(keys)


@pytest.mark.parametrize("persona", PERSONAS)
@pytest.mark.parametrize("change", [None, "brief_shared_full"])
def test_pages_and_chat_retrieval_agree(
    make_client: AppFactory, catalog: Catalog, persona: str, change: str | None
):
    # More than any store holds, so the search returns everything the user may see.
    client: TestClient = make_client(per_store=20)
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
