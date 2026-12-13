"""Test doubles for the boundaries: the model, the MCP session and the Permit SDK."""

from collections.abc import Sequence
from pathlib import Path
from typing import Any

from mcp import types
from pydantic import SecretStr

from app.agent import Message, Reply, ToolSpec
from app.config import Settings


def make_settings(tmp_path: Path, **overrides: Any) -> Settings:
    """Settings for a test, without reading .env."""
    values: dict[str, Any] = {
        "permit_api_key": SecretStr("test-key"),
        "permit_api_url": "http://permit.test",
        "permit_pdp_url": "http://pdp.test",
        "db_path": tmp_path / "test.db",
        **overrides,
    }
    return Settings(_env_file=None, **values)


def tool(name: str, *params: str) -> types.Tool:
    """An MCP tool whose arguments are all required strings."""
    return types.Tool(
        name=name,
        description=f"The {name} tool.",
        inputSchema={
            "type": "object",
            "properties": {param: {"type": "string"} for param in params},
            "required": list(params),
        },
    )


ALL_TOOLS = [
    tool("list_resource_instances"),
    tool("create_access_request", "user_id", "role", "reason", "resource_instance"),
    tool("list_access_requests", "user_id", "resource_instance"),
    tool("approve_access_request", "user_id", "access_request_id"),
    tool("create_operation_approval", "user_id", "reason", "resource_instance"),
    tool("approve_operation_approval", "user_id", "operation_approval_id"),
    tool("list_dishes", "user_id", "restaurant_id"),
    tool("order_dish", "user_id", "restaurant_id", "dish_name"),
]


def text_result(*texts: str, is_error: bool = False) -> types.CallToolResult:
    """A tool result with one text block per text."""
    return types.CallToolResult(
        content=[types.TextContent(type="text", text=t) for t in texts], isError=is_error
    )


class FakeSession:
    """An MCP session whose tools answer from a dict, and that records the calls."""

    def __init__(self, answers: dict[str, types.CallToolResult] | None = None) -> None:
        self.answers = answers or {}
        self.calls: list[tuple[str, dict[str, Any]]] = []

    async def list_tools(self) -> types.ListToolsResult:
        return types.ListToolsResult(tools=ALL_TOOLS)

    async def call_tool(
        self, name: str, arguments: dict[str, Any] | None = None
    ) -> types.CallToolResult:
        self.calls.append((name, dict(arguments or {})))
        return self.answers.get(name, text_result("ok"))


class FakeModel:
    """A model that gives the replies it was given, in order, and records what it saw."""

    def __init__(self, *replies: Reply) -> None:
        self.replies = list(replies)
        self.seen_tools: list[list[str]] = []
        self.seen_system: list[str] = []

    async def reply(
        self, history: Sequence[Message], tools: Sequence[ToolSpec], system: str
    ) -> Reply:
        self.seen_tools.append([t.name for t in tools])
        self.seen_system.append(system)
        return self.replies.pop(0)


class Events:
    """Collects the events the agent emits."""

    def __init__(self) -> None:
        self.items: list[dict[str, Any]] = []

    async def __call__(self, event: dict[str, Any]) -> None:
        self.items.append(event)

    def of(self, kind: str) -> list[dict[str, Any]]:
        return [e for e in self.items if e["type"] == kind]
