import asyncio
import json
import socket
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from mcp import Client
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import CallToolResult, TextContent
from permit.api.models import ErrorCode, ErrorDetails, RoleAssignmentRemove
from permit.exceptions import PermitConnectionError, PermitNotFoundError
from permit_mcp import ConfigError, Settings

from app import db, food_ordering_mcp
from app.food_ordering_mcp import build_server, create_permit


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


class UnreachablePermit(FakePermit):
    """A Permit client whose PDP does not answer."""

    async def check(self, user: str, action: str, resource: str) -> bool:
        raise PermitConnectionError("the PDP is down")


@pytest.fixture
def db_path(tmp_path: Path) -> Path:
    path = tmp_path / "food.db"
    db.init_db(path)
    return path


def server(permit: FakePermit, db_path: Path, user: str | None) -> MCPServer:
    settings = Settings(
        api_key="test-key",
        resource="restaurants",
        access_request_element="restaurant-requests",
        operation_approval_element="dish-requests",
        user=user,
    )
    return build_server(permit, db_path, settings)  # ty: ignore[invalid-argument-type]


def texts_of(result: object) -> list[str]:
    assert isinstance(result, CallToolResult)
    return [block.text for block in result.content if isinstance(block, TextContent)]


async def call(mcp: MCPServer, name: str, **args: Any) -> list[str]:
    return texts_of(await mcp.call_tool(name, args))


async def test_the_server_has_permit_mcps_tools_and_the_food_tools(db_path: Path) -> None:
    names = {t.name for t in await server(FakePermit(), db_path, "rose").list_tools()}
    assert {
        "list_dishes",
        "order_dish",
        "create_access_request",
        "list_resource_instances",
    } <= names


async def test_no_tool_takes_the_user_as_an_argument(db_path: Path) -> None:
    for tool in await server(FakePermit(), db_path, "rose").list_tools():
        assert not {"user", "user_id"} & tool.input_schema["properties"].keys()


def test_the_server_needs_a_user(db_path: Path) -> None:
    with pytest.raises(ConfigError, match="PERMIT_MCP_USER"):
        server(FakePermit(), db_path, None)


@pytest.mark.parametrize(
    ("name", "args"),
    [
        ("list_dishes", {"restaurant_id": "sushi-world"}),
        ("order_dish", {"restaurant_id": "sushi-world", "dish_name": "Tempura"}),
    ],
)
async def test_a_user_id_from_the_model_changes_nothing(
    db_path: Path, name: str, args: dict[str, str]
) -> None:
    permit = FakePermit(("joe", "read", "restaurants:sushi-world"))
    async with Client(server(permit, db_path, "rose")) as client:
        result = await client.call_tool(name, {**args, "user_id": "joe"})
    assert result.is_error
    assert "not permitted" in texts_of(result)[0]


@pytest.mark.parametrize(
    ("name", "args"),
    [
        ("list_dishes", {"restaurant_id": "pizza-palace"}),
        ("order_dish", {"restaurant_id": "pizza-palace", "dish_name": "Cheese Pizza"}),
    ],
)
async def test_nothing_happens_when_the_pdp_does_not_answer(
    db_path: Path, name: str, args: dict[str, str]
) -> None:
    async with Client(server(UnreachablePermit(), db_path, "henry")) as client:
        result = await client.call_tool(name, args)
    assert result.is_error
    assert texts_of(result) == [
        f"Error executing tool {name}: Permit did not answer, so nothing was done. Try again."
    ]


async def test_list_dishes_when_permitted(db_path: Path) -> None:
    mcp = server(FakePermit(("rose", "read", "restaurants:burger-bonanza")), db_path, "rose")
    texts = await call(mcp, "list_dishes", restaurant_id="burger-bonanza")
    assert [json.loads(t) for t in texts] == [
        {"name": "Fries", "price": 3.49},
        {"name": "Classic Burger", "price": 7.99},
        {"name": "Deluxe Burger", "price": 12.99},
    ]


async def test_list_dishes_when_denied(db_path: Path) -> None:
    mcp = server(FakePermit(), db_path, "rose")
    with pytest.raises(ToolError, match="not permitted to view dishes"):
        await call(mcp, "list_dishes", restaurant_id="fancy-french")


async def test_a_parent_orders_any_dish_without_an_approval(db_path: Path) -> None:
    permit = FakePermit(("joe", "read", "restaurants:sushi-world"))
    mcp = server(permit, db_path, "joe")
    texts = await call(mcp, "order_dish", restaurant_id="sushi-world", dish_name="sushi platter")
    assert texts == ["Order placed: Sushi Platter ($22.99)."]
    assert permit.api.users.removed == []


async def test_a_child_orders_a_cheap_dish_without_an_approval(db_path: Path) -> None:
    permit = FakePermit(("henry", "read", "restaurants:pizza-palace"))
    texts = await call(
        server(permit, db_path, "henry"),
        "order_dish",
        restaurant_id="pizza-palace",
        dish_name="Cheese Pizza",
    )
    assert texts == ["Order placed: Cheese Pizza ($8.99)."]


async def test_a_child_needs_an_approval_above_the_limit(db_path: Path) -> None:
    permit = FakePermit(("henry", "read", "restaurants:pizza-palace"))
    with pytest.raises(ToolError, match=r"costs \$10.99.*request an approval"):
        await call(
            server(permit, db_path, "henry"),
            "order_dish",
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
        server(permit, db_path, "henry"),
        "order_dish",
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
            server(permit, db_path, "henry"),
            "order_dish",
            restaurant_id="pizza-palace",
            dish_name="Pepperoni Pizza",
        )


def make_not_found() -> PermitNotFoundError:
    """A PermitNotFoundError, as the SDK raises it for a 404."""
    details = ErrorDetails(id="1", title="not found", error_code=ErrorCode.NOT_FOUND)
    response = SimpleNamespace(url="http://permit.test", status=404, request_info=None)
    return PermitNotFoundError(response, details, {})  # ty: ignore[invalid-argument-type]


@pytest.mark.parametrize(
    ("user", "restaurant", "dish", "message"),
    [
        ("rose", "sushi-world", "Sushi Platter", "not permitted to order"),
        ("rose", "burger-bonanza", "Pizza", "no dish called 'Pizza'"),
        ("ghost", "burger-bonanza", "Fries", "no user 'ghost'"),
    ],
)
async def test_order_refusals(
    db_path: Path, user: str, restaurant: str, dish: str, message: str
) -> None:
    permit = FakePermit(
        ("rose", "read", "restaurants:burger-bonanza"),
        ("ghost", "read", "restaurants:burger-bonanza"),
    )
    with pytest.raises(ToolError, match=message):
        await call(
            server(permit, db_path, user), "order_dish", restaurant_id=restaurant, dish_name=dish
        )


async def test_a_pdp_that_never_answers_refuses_within_the_timeout(
    db_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(food_ordering_mcp, "PDP_TIMEOUT_SECONDS", 1)
    # It accepts connections and nothing reads them.
    with socket.create_server(("127.0.0.1", 0)) as hung_pdp:
        settings = Settings(
            api_key="test-key",
            pdp_url=f"http://127.0.0.1:{hung_pdp.getsockname()[1]}",
            resource="restaurants",
            access_request_element="restaurant-requests",
            operation_approval_element="dish-requests",
            user="rose",
        )
        mcp = build_server(create_permit(settings), db_path, settings)
        with pytest.raises(ToolError, match="Permit did not answer"):
            async with asyncio.timeout(10):
                await mcp.call_tool("list_dishes", {"restaurant_id": "burger-bonanza"})
