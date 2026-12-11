"""The app's GraphQL client for Hasura, which keeps the users in Postgres."""

from dataclasses import dataclass
from typing import Any, TypedDict

import httpx


class HasuraError(Exception):
    """Hasura answered the query with GraphQL errors, such as a duplicate email.

    Args:
        message: The first error's message.
        code: The first error's `extensions.code`, such as `constraint-violation`, if it has one.
    """

    def __init__(self, message: str, code: str | None = None) -> None:
        super().__init__(message)
        self.code = code


class StoredUser(TypedDict):
    """A row of the `user` table, as the queries below select it."""

    id: int
    email: str
    password: str
    animal: str | None


class Animal(TypedDict):
    """One user's email and animal, as `/animals` returns them."""

    email: str
    animal: str | None


_USER_FIELDS = "id email password animal"


@dataclass
class HasuraClient:
    """Runs GraphQL queries against Hasura with the admin secret.

    Args:
        url: Hasura's GraphQL endpoint, such as `http://localhost:8080/v1/graphql`.
        http: An `httpx.Client` whose headers carry `X-Hasura-Admin-Secret`.
    """

    url: str
    http: httpx.Client

    @classmethod
    def connect(cls, url: str, admin_secret: str) -> "HasuraClient":
        """Returns a client for the Hasura GraphQL endpoint at `url`."""
        headers = {"X-Hasura-Admin-Secret": admin_secret}
        return cls(url, httpx.Client(headers=headers, timeout=10))

    def run_query(self, query: str, variables: dict[str, Any]) -> dict[str, Any]:
        """Runs `query` and returns its `data`.

        Raises:
            httpx.HTTPError: Hasura could not be reached or answered with an HTTP error.
            HasuraError: Hasura answered with GraphQL errors.
        """
        response = self.http.post(self.url, json={"query": query, "variables": variables})
        response.raise_for_status()
        body = response.json()
        if body.get("errors"):
            first = body["errors"][0]
            raise HasuraError(first["message"], first.get("extensions", {}).get("code"))
        return body["data"]

    def find_user_by_email(self, email: str) -> StoredUser | None:
        """Returns the user with this email, or None."""
        data = self.run_query(
            f"""
            query UserByEmail($email: String!) {{
              user(where: {{email: {{_eq: $email}}}}, limit: 1) {{ {_USER_FIELDS} }}
            }}
            """,
            {"email": email},
        )
        users: list[StoredUser] = data["user"]
        return users[0] if users else None

    def create_user(self, email: str, password_hash: str, animal: str | None) -> StoredUser:
        """Inserts a user. Raises `HasuraError` when the email is taken."""
        data = self.run_query(
            f"""
            mutation CreateUser($email: String!, $password: String!, $animal: String) {{
              insert_user_one(object: {{email: $email, password: $password, animal: $animal}}) {{
                {_USER_FIELDS}
              }}
            }}
            """,
            {"email": email, "password": password_hash, "animal": animal},
        )
        return data["insert_user_one"]

    def update_password(self, user_id: int, password_hash: str) -> None:
        """Replaces the user's password hash."""
        self.run_query(
            """
            mutation UpdatePassword($id: Int!, $password: String!) {
              update_user_by_pk(pk_columns: {id: $id}, _set: {password: $password}) { id }
            }
            """,
            {"id": user_id, "password": password_hash},
        )

    def delete_user(self, user_id: int) -> None:
        """Deletes the user."""
        self.run_query(
            """
            mutation DeleteUser($id: Int!) {
              delete_user_by_pk(id: $id) { id }
            }
            """,
            {"id": user_id},
        )

    def list_animals(self) -> list[Animal]:
        """Returns every user's email and animal, ordered by email."""
        data = self.run_query(
            """
            query ListAnimals {
              user(order_by: {email: asc}) { email animal }
            }
            """,
            {},
        )
        return data["user"]
