import runpy
import secrets
from pathlib import Path

import pytest
from fastmcp.utilities.tests import asgi_client

from example import client, setup_permit

README = Path(__file__).parents[1] / "README.md"


class ExamplePolicy:
    """Answers from the roles that the setup writes, and its rule on conditional-greet."""

    async def check(self, user, action, resource):
        role_key = setup_permit.USERS[user["key"]]
        role = next(role for role in setup_permit.ROLES if role.key == role_key)
        return f"{resource['type']}:{action}" in (role.permissions or []) or (
            action == "conditional-greet" and resource["attributes"].get("arg_number", 0) > 10
        )

    async def bulk_check(self, checks):
        return [await self.check(**check) for check in checks]


@pytest.fixture(autouse=True)
def _example_server(monkeypatch):
    """Point the example client at the example server, with its Permit client replaced."""
    monkeypatch.setenv("DEMO_JWT_SECRET", secrets.token_hex(32))
    monkeypatch.setenv("PERMIT_MCP_PERMIT_API_KEY", "key")
    monkeypatch.setattr("permit_fastmcp.middleware.middleware.Permit", lambda **_: ExamplePolicy())
    mcp = runpy.run_module("example.server")["mcp"]
    monkeypatch.setattr(client, "Client", lambda _url, auth: asgi_client(mcp, auth=auth))


async def test_a_member_gets_the_answers_in_the_readme(capsys):
    await client.main("bob")
    documented = README.read_text().split("```text\n")[1].split("```")[0]
    assert capsys.readouterr().out == documented


async def test_an_admin_may_use_every_tool(capsys):
    await client.main("alice")
    assert capsys.readouterr().out.splitlines() == [
        "alice sees: greet, greet-jwt, conditional-greet",
        "greet {'name': 'Ada'} -> Hello, Ada!",
        "greet-jwt {} -> Hello, alice! (secure)",
        "conditional-greet {'name': 'Ada', 'number': 5} -> Hello, Ada! Your number is 5.",
        "conditional-greet {'name': 'Ada', 'number': 11} -> Hello, Ada! Your number is 11.",
    ]
