import pytest
from fastapi.testclient import TestClient

from app.records import Catalog
from app.redaction import FIELDS
from tests.conftest import PERSONAS, as_user, expected_levels


def check_fields(record_json: dict, level: str | None) -> None:
    assert level is not None
    assert record_json["level"] == level
    rules = FIELDS[record_json["type"]]
    for rule, field in zip(rules, record_json["fields"], strict=True):
        assert field["name"] == rule.name
        if level in rule.shown_at:
            assert field["state"] == "shown"
            assert "value" in field
        elif rule.partial and level in rule.partial.levels:
            assert field["state"] == "partial"
        else:
            assert field["state"] == "withheld"
            assert "value" not in field


@pytest.mark.parametrize("persona", PERSONAS)
def test_product_list_shows_each_product_at_its_level(
    client: TestClient, catalog: Catalog, persona: str
):
    levels = expected_levels()[persona]
    listed = client.get("/api/products", headers=as_user(persona)).json()
    # The catalog's order is by line, then stage.
    assert [p["key"] for p in listed] == [k for k in catalog.products if levels[k] is not None]
    for product in listed:
        check_fields(product, levels[product["key"]])


@pytest.mark.parametrize("persona", PERSONAS)
def test_every_record_page_at_its_level_or_404(client: TestClient, catalog: Catalog, persona: str):
    levels = expected_levels()[persona]
    unknown = client.get("/api/products/no-such-key", headers=as_user(persona))
    for key in catalog.products:
        response = client.get(f"/api/products/{key}", headers=as_user(persona))
        if levels[key] is None:
            assert response.status_code == 404
            assert response.json() == unknown.json()
            continue
        body = response.json()
        check_fields(body["product"], levels[key])
        listed = {d["key"]: d for d in body["documents"]}
        for doc in catalog.documents_of(catalog.products[key]):
            if levels[doc.key] is None:
                assert doc.key not in listed
            else:
                check_fields(listed[doc.key], levels[doc.key])
    for key in catalog.documents:
        response = client.get(f"/api/documents/{key}", headers=as_user(persona))
        if levels[key] is None:
            assert response.status_code == 404
            assert response.json() == unknown.json()
        else:
            check_fields(response.json()["document"], levels[key])


def test_hidden_products_are_left_out_of_the_list(client: TestClient):
    keys = [p["key"] for p in client.get("/api/products", headers=as_user("sefa")).json()]
    assert len(keys) == 7
    assert "driftlark-parafoil" not in keys
    assert "kettlequarrel" not in keys


def test_can_share_follows_the_owner_role(client: TestClient):
    brief = "/api/documents/humblerook-design-brief"
    assert client.get(brief, headers=as_user("odalys")).json()["can_share"] is True
    assert client.get(brief, headers=as_user("sefa")).json()["can_share"] is False


@pytest.mark.parametrize("headers", [{}, {"X-Demo-User": "mallory"}, {"X-Demo-User": ""}])
@pytest.mark.parametrize("path", ["/api/products", "/api/personas", "/api/documents/x"])
def test_missing_or_unknown_persona_gets_401(client: TestClient, headers: dict, path: str):
    assert client.get(path, headers=headers).status_code == 401


def test_personas_list_their_attributes(client: TestClient):
    personas = client.get("/api/personas", headers=as_user("callum")).json()
    assert [p["key"] for p in personas] == list(PERSONAS)
    assert personas[1]["attributes"] == {
        "department": "design",
        "lines": ["kites"],
        "employment": "employee",
    }


def test_healthz_needs_no_persona(client: TestClient):
    assert client.get("/healthz").json() == {"status": "ok"}
