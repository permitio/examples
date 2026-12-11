import json

import httpx
import pytest

import util

HASURA = "http://hasura.test/v1/graphql"
APP = "http://app.test"


def fake_http(handler: httpx.MockTransport) -> httpx.Client:
    return httpx.Client(transport=handler)


def test_create_user_calls_the_signup_action_without_an_admin_secret() -> None:
    sent: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        user = {"id": 1, "email": "a@example.com", "animal": "fox"}
        return httpx.Response(200, json={"data": {"signup": user}})

    with fake_http(httpx.MockTransport(handler)) as http:
        user = util.create_user(http, HASURA, "a@example.com", "Pass123", "fox")

    assert user["email"] == "a@example.com"
    body = json.loads(sent[0].content)
    assert "signup(" in body["query"]
    assert body["variables"] == {"email": "a@example.com", "password": "Pass123", "animal": "fox"}
    assert "x-hasura-admin-secret" not in sent[0].headers


def test_hasuras_graphql_errors_become_client_errors() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"errors": [{"message": "Invalid credentials"}]})

    with (
        fake_http(httpx.MockTransport(handler)) as http,
        pytest.raises(util.ClientError, match="Invalid credentials"),
    ):
        util.login(http, HASURA, "a@example.com", "wrong")


def test_list_animals_sends_the_token_and_reports_a_deny() -> None:
    sent: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        return httpx.Response(403, json={"message": "Not allowed"})

    with (
        fake_http(httpx.MockTransport(handler)) as http,
        pytest.raises(util.ClientError, match="403: Not allowed"),
    ):
        util.list_animals(http, APP, "the-token")

    assert sent[0].headers["Authorization"] == "Bearer the-token"
    assert str(sent[0].url) == f"{APP}/animals"


def test_main_signs_in_then_lists_and_prints_json(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/graphql":
            return httpx.Response(200, json={"data": {"login": {"token": "t"}}})
        assert request.headers["Authorization"] == "Bearer t"
        return httpx.Response(200, json=[{"email": "a@example.com", "animal": "fox"}])

    real_client = httpx.Client
    monkeypatch.setattr(
        util.httpx,
        "Client",
        lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs),
    )
    monkeypatch.setenv("HASURA_GRAPHQL_URL", HASURA)
    monkeypatch.setenv("APP_URL", APP)

    assert util.main(["list-animals", "a@example.com", "Pass123"]) == 0
    assert json.loads(capsys.readouterr().out) == [{"email": "a@example.com", "animal": "fox"}]


def test_main_exits_1_and_says_why_when_a_call_fails(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused")

    real_client = httpx.Client
    monkeypatch.setattr(
        util.httpx,
        "Client",
        lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs),
    )

    assert util.main(["create-user", "a@example.com", "Pass123"]) == 1
    assert "Failed: connection refused" in capsys.readouterr().err
