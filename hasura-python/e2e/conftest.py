"""Clients of the end-to-end test: Hasura's GraphQL endpoint and the app, as Compose publishes them.

The stack runs in Docker Compose (see the README's "End-to-end test"). `APP_PORT` and
`HASURA_PORT` are read the way Compose reads them.
"""

import os
from collections.abc import Iterator
from typing import Any

import httpx
import pytest


class Hasura:
    """Calls Hasura without a token, as the `anonymous` role, the way a front end does."""

    def __init__(self, client: httpx.Client) -> None:
        self._client = client

    def graphql(self, query: str, **variables: object) -> dict[str, Any]:
        """Returns the whole GraphQL response: `data`, or `errors` when the action refused."""
        response = self._client.post("/v1/graphql", json={"query": query, "variables": variables})
        response.raise_for_status()
        return response.json()

    def login(self, email: str, password: str) -> dict[str, Any]:
        """The `login` action's GraphQL response."""
        return self.graphql(
            "mutation ($email: String!, $password: String!) "
            "{ login(email: $email, password: $password) { token } }",
            email=email,
            password=password,
        )

    def token(self, email: str, password: str) -> str:
        """Signs in and returns the token, or fails the test with Hasura's answer."""
        result = self.login(email, password)
        assert "errors" not in result, result
        return result["data"]["login"]["token"]

    def signup(self, email: str, password: str, animal: str) -> dict[str, Any]:
        """The `signup` action's GraphQL response."""
        return self.graphql(
            "mutation ($email: String!, $password: String!, $animal: String) "
            "{ signup(email: $email, password: $password, animal: $animal) { id email animal } }",
            email=email,
            password=password,
            animal=animal,
        )


@pytest.fixture(scope="session")
def hasura() -> Iterator[Hasura]:
    base_url = f"http://127.0.0.1:{os.environ.get('HASURA_PORT', '8080')}"
    with httpx.Client(base_url=base_url, timeout=30) as client:
        yield Hasura(client)


@pytest.fixture(scope="session")
def app() -> Iterator[httpx.Client]:
    base_url = f"http://127.0.0.1:{os.environ.get('APP_PORT', '3000')}"
    with httpx.Client(base_url=base_url, timeout=30) as client:
        yield client
