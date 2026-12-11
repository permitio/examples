import json
from collections.abc import Callable

import httpx
import pytest

from hasura import HasuraClient, HasuraError

URL = "http://hasura.test/v1/graphql"


def hasura_answering(
    answer: Callable[[dict], httpx.Response], sent: list[httpx.Request]
) -> HasuraClient:
    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        return answer(json.loads(request.content))

    http = httpx.Client(
        headers={"X-Hasura-Admin-Secret": "secret"}, transport=httpx.MockTransport(handler)
    )
    return HasuraClient(URL, http)


def test_queries_post_to_the_endpoint_with_the_admin_secret_and_the_variables() -> None:
    sent: list[httpx.Request] = []
    user = {"id": 1, "email": "a@example.com", "password": "h", "animal": "fox"}
    client = hasura_answering(
        lambda _body: httpx.Response(200, json={"data": {"user": [user]}}), sent
    )

    assert client.find_user_by_email("a@example.com") == user

    (request,) = sent
    assert str(request.url) == URL
    assert request.headers["X-Hasura-Admin-Secret"] == "secret"
    assert json.loads(request.content)["variables"] == {"email": "a@example.com"}


def test_find_user_by_email_returns_none_when_there_is_no_such_user() -> None:
    client = hasura_answering(lambda _body: httpx.Response(200, json={"data": {"user": []}}), [])

    assert client.find_user_by_email("nobody@example.com") is None


def test_create_user_sends_the_hash_and_the_animal() -> None:
    sent: list[httpx.Request] = []
    row = {"id": 7, "email": "a@example.com", "password": "hash", "animal": None}
    client = hasura_answering(
        lambda _body: httpx.Response(200, json={"data": {"insert_user_one": row}}), sent
    )

    assert client.create_user("a@example.com", "hash", None) == row
    body = json.loads(sent[0].content)
    assert "insert_user_one" in body["query"]
    assert body["variables"] == {"email": "a@example.com", "password": "hash", "animal": None}


def test_graphql_errors_raise_hasura_error_with_the_first_message_and_code() -> None:
    errors = {
        "errors": [
            {"message": "Uniqueness violation", "extensions": {"code": "constraint-violation"}},
            {"message": "second"},
        ]
    }
    client = hasura_answering(lambda _body: httpx.Response(200, json=errors), [])

    with pytest.raises(HasuraError, match=r"^Uniqueness violation$") as raised:
        client.create_user("a@example.com", "hash", None)
    assert raised.value.code == "constraint-violation"


def test_a_graphql_error_without_extensions_has_no_code() -> None:
    errors = {"errors": [{"message": "boom"}]}
    client = hasura_answering(lambda _body: httpx.Response(200, json=errors), [])

    with pytest.raises(HasuraError) as raised:
        client.list_animals()
    assert raised.value.code is None


def test_an_http_error_from_hasura_raises_httpx_errors() -> None:
    client = hasura_answering(lambda _body: httpx.Response(500, text="boom"), [])

    with pytest.raises(httpx.HTTPStatusError):
        client.list_animals()


def test_update_delete_and_list_send_their_operations() -> None:
    sent: list[httpx.Request] = []
    data = {"data": {"user": [{"email": "a@example.com", "animal": "fox"}]}}
    client = hasura_answering(lambda _body: httpx.Response(200, json=data), sent)

    client.update_password(3, "new-hash")
    client.delete_user(3)
    assert client.list_animals() == [{"email": "a@example.com", "animal": "fox"}]

    bodies = [json.loads(request.content) for request in sent]
    assert "update_user_by_pk" in bodies[0]["query"]
    assert bodies[0]["variables"] == {"id": 3, "password": "new-hash"}
    assert "delete_user_by_pk" in bodies[1]["query"]
    assert bodies[1]["variables"] == {"id": 3}
    assert "order_by: {email: asc}" in bodies[2]["query"]


def test_connect_keeps_the_url_and_sets_the_admin_secret_header() -> None:
    client = HasuraClient.connect(URL, "secret")

    assert client.url == URL
    assert client.http.headers["X-Hasura-Admin-Secret"] == "secret"
    client.http.close()
