"""A command-line client: signs up and in through Hasura's actions, then calls `/animals`.

    python util.py create-user user@example.com Pass123 --animal fox
    python util.py list-animals user@example.com Pass123

It talks to Hasura as an anonymous user (no admin secret), the way a front end would. Set
`HASURA_GRAPHQL_URL` and `APP_URL` when Hasura or the app are not on their default ports.
"""

import argparse
import json
import os
import sys
from typing import Any

import httpx

SIGNUP = """
mutation Signup($email: String!, $password: String!, $animal: String) {
  signup(email: $email, password: $password, animal: $animal) { id email animal }
}
"""
LOGIN = """
mutation Login($email: String!, $password: String!) {
  login(email: $email, password: $password) { token }
}
"""


class ClientError(Exception):
    """Hasura or the app refused the request."""


def graphql(http: httpx.Client, url: str, query: str, variables: dict[str, Any]) -> dict[str, Any]:
    """Runs a GraphQL operation against Hasura and returns its `data`."""
    response = http.post(url, json={"query": query, "variables": variables})
    body = response.json()
    if body.get("errors"):
        raise ClientError(body["errors"][0]["message"])
    response.raise_for_status()
    return body["data"]


def create_user(
    http: httpx.Client, hasura_url: str, email: str, password: str, animal: str | None
) -> dict[str, Any]:
    """Calls Hasura's `signup` action. Returns the new user."""
    variables = {"email": email, "password": password, "animal": animal}
    return graphql(http, hasura_url, SIGNUP, variables)["signup"]


def login(http: httpx.Client, hasura_url: str, email: str, password: str) -> str:
    """Calls Hasura's `login` action. Returns the token."""
    variables = {"email": email, "password": password}
    return graphql(http, hasura_url, LOGIN, variables)["login"]["token"]


def list_animals(http: httpx.Client, app_url: str, token: str) -> list[dict[str, Any]]:
    """Calls the app's `/animals` with the token. Raises `ClientError` when Permit denies it."""
    response = http.get(f"{app_url}/animals", headers={"Authorization": f"Bearer {token}"})
    if response.status_code != httpx.codes.OK:
        raise ClientError(f"{response.status_code}: {response.json().get('message')}")
    return response.json()


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("create-user", help="sign up through Hasura")
    create.add_argument("email")
    create.add_argument("password")
    create.add_argument("--animal")
    animals = commands.add_parser("list-animals", help="sign in, then call /animals")
    animals.add_argument("email")
    animals.add_argument("password")
    return parser


def main(argv: list[str] | None = None) -> int:
    """Runs the command in `argv` and prints its result as JSON. Returns the exit code."""
    args = _parser().parse_args(argv)
    hasura_url = os.environ.get("HASURA_GRAPHQL_URL", "http://localhost:8080/v1/graphql")
    app_url = os.environ.get("APP_URL", "http://localhost:3000")
    with httpx.Client(timeout=15) as http:
        try:
            if args.command == "create-user":
                result: Any = create_user(http, hasura_url, args.email, args.password, args.animal)
            else:
                result = list_animals(
                    http, app_url, login(http, hasura_url, args.email, args.password)
                )
        except (ClientError, httpx.HTTPError) as error:
            print(f"Failed: {error}", file=sys.stderr)
            return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
