import asyncio
import json
import socket
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from mcp.server.fastmcp import FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.types import TextContent
from permit.api.models import ErrorCode, ErrorDetails, RoleAssignmentRemove
from permit.exceptions import PermitNotFoundError

from app import db, food_ordering_mcp
from app.food_ordering_mcp import build_server, create_permit
from tests.fakes import make_settings


class FakeUsers:
    """permit.api.users: records unassignments, and fails like Permit when there is none."""

    def __init__(self, error: Exception | None = None) -> None:
        self.error = error
        self.removed: list[RoleAssignmentRemove] = []

    async def unassign_role(self, unassignment: RoleAssignmentRemove) -> None:
        if self.error:
            raise self.error
        self.removed.append(unassignment)


class FakePermit:
    """The Permit client: allows the (user, action, resource) triples it was given."""

    def __init__(self, *allowed: tuple[str, str, str], users: FakeUsers | None = None) -> None:
        self.allowed = set(allowed)
        self.api = SimpleNamespace(users=users or FakeUsers())

    async def check(self, user: str, action: str, resource: str) -> bool:
        return (user, action, resource) in self.allowed


@pytest.fixture
def db_path(tmp_path: Path) -> Path:
    path = tmp_path / "food.db"
    db.init_db(path)
    return path


def server(permit: FakePermit, db_path: Path) -> FastMCP:
    return build_server(permit, db_path, "default")  # ty: ignore[invalid-argument-type]


async def call(mcp: FastMCP, name: str, **args: Any) -> list[str]:
    result = await mcp.call_tool(name, args)
    # A tool with an output schema gives its content blocks and its structured result.
    assert isinstance(result, tuple)
    content, _structured = result
    return [block.text for block in content if isinstance(block, TextContent)]


async def test_the_server_has_permit_mcps_tools_and_the_food_tools(db_path: Path) -> None:
    names = {t.name for t in await server(FakePermit(), db_path).list_tools()}
    assert {
        "list_dishes",
        "order_dish",
        "create_access_request",
        "list_resource_instances",
    } <= names


async def test_list_dishes_when_permitted(db_path: Path) -> None:
    mcp = server(FakePermit(("rose", "read", "restaurants:burger-bonanza")), db_path)
    texts = await call(mcp, "list_dishes", user_id="rose", restaurant_id="burger-bonanza")
    assert [json.loads(t) for t in texts] == [
        {"name": "Fries", "price": 3.49},
        {"name": "Classic Burger", "price": 7.99},
        {"name": "Deluxe Burger", "price": 12.99},
    ]


async def test_list_dishes_when_denied(db_path: Path) -> None:
    mcp = server(FakePermit(), db_path)
    with pytest.raises(ToolError, match="not permitted to view dishes"):
        await call(mcp, "list_dishes", user_id="rose", restaurant_id="fancy-french")


async def test_a_parent_orders_any_dish_without_an_approval(db_path: Path) -> None:
    permit = FakePermit(("joe", "read", "restaurants:sushi-world"))
    mcp = server(permit, db_path)
    texts = await call(
        mcp, "order_dish", user_id="joe", restaurant_id="sushi-world", dish_name="sushi platter"
    )
    assert texts == ["Order placed: Sushi Platter ($22.99)."]
    assert permit.api.users.removed == []


async def test_a_child_orders_a_cheap_dish_without_an_approval(db_path: Path) -> None:
    permit = FakePermit(("henry", "read", "restaurants:pizza-palace"))
    texts = await call(
        server(permit, db_path),
        "order_dish",
        user_id="henry",
        restaurant_id="pizza-palace",
        dish_name="Cheese Pizza",
    )
    assert texts == ["Order placed: Cheese Pizza ($8.99)."]


async def test_a_child_needs_an_approval_above_the_limit(db_path: Path) -> None:
    permit = FakePermit(("henry", "read", "restaurants:pizza-palace"))
    with pytest.raises(ToolError, match=r"costs \$10.99.*request an approval"):
        await call(
            server(permit, db_path),
            "order_dish",
            user_id="henry",
            restaurant_id="pizza-palace",
            dish_name="Pepperoni Pizza",
        )
    assert permit.api.users.removed == []


async def test_an_approval_is_used_up_by_the_order(db_path: Path) -> None:
    permit = FakePermit(
        ("henry", "read", "restaurants:pizza-palace"),
        ("henry", "operate", "restaurants:pizza-palace"),
    )
    texts = await call(
        server(permit, db_path),
        "order_dish",
        user_id="henry",
        restaurant_id="pizza-palace",
        dish_name="Pepperoni Pizza",
    )
    assert texts == ["Order placed: Pepperoni Pizza ($10.99)."]
    [removed] = permit.api.users.removed
    assert (removed.user, removed.role, removed.resource_instance, removed.tenant) == (
        "henry",
        "_Approved_",
        "restaurants:pizza-palace",
        "default",
    )


async def test_an_approval_already_used_refuses_the_order(db_path: Path) -> None:
    error = make_not_found()
    permit = FakePermit(
        ("henry", "read", "restaurants:pizza-palace"),
        ("henry", "operate", "restaurants:pizza-palace"),
        users=FakeUsers(error),
    )
    with pytest.raises(ToolError, match="already used"):
        await call(
            server(permit, db_path),
            "order_dish",
            user_id="henry",
            restaurant_id="pizza-palace",
            dish_name="Pepperoni Pizza",
        )


def make_not_found() -> PermitNotFoundError:
    """A PermitNotFoundError, as the SDK raises it for a 404."""
    details = ErrorDetails(id="1", title="not found", error_code=ErrorCode.NOT_FOUND)
    response = SimpleNamespace(url="http://permit.test", status=404, request_info=None)
    return PermitNotFoundError(response, details, {})  # ty: ignore[invalid-argument-type]


@pytest.mark.parametrize(
    ("args", "message"),
    [
        (
            {"user_id": "rose", "restaurant_id": "sushi-world", "dish_name": "Sushi Platter"},
            "not permitted to order",
        ),
        (
            {"user_id": "rose", "restaurant_id": "burger-bonanza", "dish_name": "Pizza"},
            "no dish called 'Pizza'",
        ),
        (
            {"user_id": "ghost", "restaurant_id": "burger-bonanza", "dish_name": "Fries"},
            "no user 'ghost'",
        ),
    ],
)
async def test_order_refusals(db_path: Path, args: dict[str, str], message: str) -> None:
    permit = FakePermit(
        ("rose", "read", "restaurants:burger-bonanza"),
        ("ghost", "read", "restaurants:burger-bonanza"),
    )
    with pytest.raises(ToolError, match=message):
        await call(server(permit, db_path), "order_dish", **args)


async def test_a_pdp_that_never_answers_refuses_within_the_timeout(
    db_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(food_ordering_mcp, "PDP_TIMEOUT_SECONDS", 1)
    # It accepts connections and nothing reads them.
    with socket.create_server(("127.0.0.1", 0)) as hung_pdp:
        url = f"http://127.0.0.1:{hung_pdp.getsockname()[1]}"
        permit = create_permit(make_settings(db_path.parent, permit_pdp_url=url))
        mcp = build_server(permit, db_path, "default")
        with pytest.raises(ToolError):
            async with asyncio.timeout(10):
                await mcp.call_tool(
                    "list_dishes", {"user_id": "rose", "restaurant_id": "burger-bonanza"}
                )
