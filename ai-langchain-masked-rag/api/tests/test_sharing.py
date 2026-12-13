from fastapi.testclient import TestClient

from tests.conftest import as_user, expected_levels

BRIEF = "/api/documents/humblerook-design-brief"
SHARE_SEFA = f"{BRIEF}/shares/sefa"


def level_of(client: TestClient, user: str, path: str = BRIEF) -> str | None:
    response = client.get(path, headers=as_user(user))
    return response.json()["document"]["level"] if response.status_code == 200 else None


def body_of(client: TestClient, user: str) -> dict:
    fields = client.get(BRIEF, headers=as_user(user)).json()["document"]["fields"]
    return next(f for f in fields if f["name"] == "body")


def product_levels(client: TestClient, user: str) -> dict[str, str]:
    return {p["key"]: p["level"] for p in client.get("/api/products", headers=as_user(user)).json()}


def test_a_title_reader_cannot_share(client: TestClient):
    assert client.get(f"{BRIEF}/shares", headers=as_user("sefa")).status_code == 403
    response = client.put(f"{BRIEF}/shares/callum", headers=as_user("sefa"), json={"level": "full"})
    assert response.status_code == 403


def test_someone_who_cannot_see_the_document_gets_404(client: TestClient):
    assert client.get(f"{BRIEF}/shares", headers=as_user("ines")).status_code == 404
    response = client.put(SHARE_SEFA, headers=as_user("ines"), json={"level": "full"})
    assert response.status_code == 404
    assert client.delete(SHARE_SEFA, headers=as_user("ines")).status_code == 404


def test_the_lead_shares_at_full_then_summary_then_revokes(client: TestClient):
    assert body_of(client, "sefa")["state"] == "withheld"
    products_before = product_levels(client, "sefa")

    response = client.put(SHARE_SEFA, headers=as_user("odalys"), json={"level": "full"})
    assert response.json() == [{"user": "sefa", "name": "Sefa Matagi", "level": "full"}]
    assert body_of(client, "sefa")["state"] == "shown"
    assert product_levels(client, "sefa") == products_before

    response = client.put(SHARE_SEFA, headers=as_user("odalys"), json={"level": "summary"})
    assert response.json() == [{"user": "sefa", "name": "Sefa Matagi", "level": "summary"}]
    assert level_of(client, "sefa") == "masked"
    assert body_of(client, "sefa")["state"] == "withheld"

    response = client.put(SHARE_SEFA, headers=as_user("odalys"), json={"level": "full"})
    assert response.json() == [{"user": "sefa", "name": "Sefa Matagi", "level": "full"}]
    assert client.get(f"{BRIEF}/shares", headers=as_user("odalys")).json() == response.json()

    assert client.delete(SHARE_SEFA, headers=as_user("odalys")).json() == []
    # Her title_reader role, derived from Humblerook, is untouched.
    assert level_of(client, "sefa") == "name"
    assert product_levels(client, "sefa") == products_before


def test_a_direct_owner_shares_her_report(client: TestClient):
    report = "/api/documents/driftlark-wind-test"
    assert level_of(client, "callum", report) is None
    response = client.put(
        f"{report}/shares/callum", headers=as_user("ines"), json={"level": "summary"}
    )
    assert response.status_code == 200
    assert level_of(client, "callum", report) == "masked"
    client.delete(f"{report}/shares/callum", headers=as_user("ines"))
    assert level_of(client, "callum", report) is None


def test_sharing_changes_no_other_level(client: TestClient, catalog):
    client.put(SHARE_SEFA, headers=as_user("odalys"), json={"level": "full"})
    expected = expected_levels("brief_shared_full")
    for user, row in expected.items():
        assert product_levels(client, user) == {
            k: v for k, v in row.items() if k in catalog.products and v is not None
        }
        for key in catalog.documents:
            assert level_of(client, user, f"/api/documents/{key}") == row[key], (user, key)


def test_unknown_user_or_level_gets_422(client: TestClient):
    odalys = as_user("odalys")
    assert (
        client.put(f"{BRIEF}/shares/mallory", headers=odalys, json={"level": "full"}).status_code
        == 422
    )
    assert client.put(SHARE_SEFA, headers=odalys, json={"level": "edit"}).status_code == 422
    assert client.put(SHARE_SEFA, headers=odalys, json={}).status_code == 422
    assert (
        client.put(f"{BRIEF}/shares/odalys", headers=odalys, json={"level": "full"}).status_code
        == 422
    )
    assert client.delete(f"{BRIEF}/shares/mallory", headers=odalys).status_code == 422
