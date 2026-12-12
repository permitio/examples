"""The chat agent: a model picks MCP tools, the agent runs them as the signed-in user."""

import copy
import json
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

from mcp import types

from app.catalog import CHILD_ROLE, Role

# The tools a child gets. Parents get every tool, including the approve and deny tools.
CHILD_TOOLS = frozenset(
    {
        "list_resource_instances",
        "create_access_request",
        "create_operation_approval",
        "list_dishes",
        "order_dish",
    }
)
# Tool calls one message may lead to before the agent stops the model.
MAX_STEPS = 8


@dataclass(frozen=True)
class ToolCall:
    """A tool call the model asked for."""

    id: str
    name: str
    args: dict[str, Any]


@dataclass(frozen=True)
class ToolResult:
    """What a tool call returned."""

    call: ToolCall
    text: str
    is_error: bool
    data: object = None


@dataclass
class Message:
    """One entry of the conversation, in the agent's own format."""

    role: Literal["user", "assistant", "tool"]
    text: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    results: list[ToolResult] = field(default_factory=list)
    # The provider's own form of an assistant message, sent back as it came (Gemini's function
    # calls carry thought signatures that it wants back).
    raw: object | None = None


@dataclass(frozen=True)
class ToolSpec:
    """A tool as the model sees it."""

    name: str
    description: str
    parameters: dict[str, Any]


@dataclass(frozen=True)
class Reply:
    """The model's answer: text, tool calls, or both."""

    text: str
    tool_calls: list[ToolCall]
    raw: object | None = None


class Model(Protocol):
    """A model that answers the conversation and may ask for tool calls."""

    async def reply(
        self, history: Sequence[Message], tools: Sequence[ToolSpec], system: str
    ) -> Reply:
        """The model's next reply."""
        ...


class ToolSession(Protocol):
    """The part of an MCP client session the agent uses."""

    async def call_tool(
        self, name: str, arguments: dict[str, Any] | None = None
    ) -> types.CallToolResult:
        """Calls an MCP tool."""
        ...


Emit = Callable[[dict[str, Any]], Awaitable[None]]


def allowed_tools(role: Role, tools: Sequence[types.Tool]) -> list[types.Tool]:
    """The MCP tools a family member with this role may use."""
    if role == "parent":
        return list(tools)
    return [tool for tool in tools if tool.name in CHILD_TOOLS]


def takes_user_id(tool: types.Tool) -> bool:
    """Whether the tool has a user_id argument, which the agent fills in."""
    return "user_id" in tool.inputSchema.get("properties", {})


def tool_spec(tool: types.Tool) -> ToolSpec:
    """The tool as the model sees it: without user_id, which the agent fills in itself."""
    schema = copy.deepcopy(tool.inputSchema)
    schema.get("properties", {}).pop("user_id", None)
    if "required" in schema:
        schema["required"] = [name for name in schema["required"] if name != "user_id"]
    return ToolSpec(tool.name, tool.description or f"Runs the {tool.name} tool.", schema)


def system_prompt(username: str, role: Role) -> str:
    """The instructions the model gets with every message."""
    return f"""You help a family order food. You are talking to {username}, a {role}.
- The tools act as {username}: never ask for a user ID.
- The restaurants are resource instances. Start by calling list_resource_instances to learn their
  keys, and pass the key as restaurant_id or resource_instance in every other tool call.
- To request access to a restaurant, use the role "{CHILD_ROLE}"; do not ask which role.
- An access request or an approval request needs a reason: ask the user for it, never make one up.
- When a tool says access is denied, say so plainly and offer the matching request."""


def result_text(result: types.CallToolResult) -> str:
    """The text of a tool result. FastMCP sends a list as one text block per item."""
    parts = [block.text for block in result.content if isinstance(block, types.TextContent)]
    return "\n".join(parts) if parts else "(no results)"


def result_data(result: types.CallToolResult) -> object:
    """A tool result as data: a list for a list result, the value otherwise, None for plain text."""
    if result.structuredContent is not None and "result" in result.structuredContent:
        return result.structuredContent["result"]
    parts = [block.text for block in result.content if isinstance(block, types.TextContent)]
    try:
        values = [json.loads(part) for part in parts]
    except json.JSONDecodeError:
        return None
    return values[0] if len(values) == 1 else values


class Agent:
    """One family member's conversation with the model and the MCP tools."""

    def __init__(
        self,
        model: Model,
        session: ToolSession,
        tools: Sequence[types.Tool],
        username: str,
        role: Role,
    ) -> None:
        self._model = model
        self._session = session
        self._username = username
        self._system = system_prompt(username, role)
        usable = allowed_tools(role, tools)
        self._specs = [tool_spec(tool) for tool in usable]
        self._with_user_id = {tool.name for tool in usable if takes_user_id(tool)}
        self.history: list[Message] = []

    @property
    def tool_names(self) -> list[str]:
        """The names of the tools the model may call."""
        return [spec.name for spec in self._specs]

    async def send(self, text: str, emit: Emit) -> None:
        """Answers one message: lets the model call tools until it replies with text only."""
        self.history.append(Message("user", text))
        for _ in range(MAX_STEPS):
            reply = await self._model.reply(self.history, self._specs, self._system)
            self.history.append(Message("assistant", reply.text, reply.tool_calls, raw=reply.raw))
            if reply.text:
                await emit({"type": "text", "content": reply.text})
            if not reply.tool_calls:
                return
            results = [await self._run(call, emit) for call in reply.tool_calls]
            self.history.append(Message("tool", results=results))
        await emit({"type": "error", "content": f"Stopped after {MAX_STEPS} rounds of tool calls."})

    async def _run(self, call: ToolCall, emit: Emit) -> ToolResult:
        if call.name not in self.tool_names:
            result = ToolResult(call, f"The tool {call.name} is not available to you.", True)
        else:
            args = dict(call.args)
            if call.name in self._with_user_id:
                # The signed-in user, whatever the model passed: a prompt can't act as someone else.
                args["user_id"] = self._username
            outcome = await self._session.call_tool(call.name, args)
            data = None if outcome.isError else result_data(outcome)
            result = ToolResult(call, result_text(outcome), outcome.isError, data)
        await emit(
            {
                "type": "tool",
                "name": call.name,
                "args": {k: v for k, v in call.args.items() if k != "user_id"},
                "result": result.text,
                "is_error": result.is_error,
            }
        )
        return result
