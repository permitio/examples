"""A stand-in for the LLM that answers from fixed rules, for running without a model.

It recognizes the demo's requests, in English, and calls the same MCP tools an LLM would; Permit
decides the same way. CI and the README's screenshots use it, so they need no model key. Messages
it understands (a request starts with "Request access" or "Request approval"), as a child:

- "Which restaurants are there?"
- "Show me the dishes at Fancy French"
- "Request access to Fancy French because it is my birthday"
- "Order the Pepperoni Pizza from Pizza Palace"
- "Request approval for the Pepperoni Pizza at Pizza Palace because I finished my homework"

and as a parent:

- "Show the access requests for Fancy French"
- "Approve henry's access request for Fancy French" (or deny)
- "Show the dish approval requests"
- "Approve henry's dish request" (or deny)
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass

from app.agent import Message, Reply, ToolCall, ToolResult, ToolSpec
from app.catalog import CHILD_ROLE, FAMILY, RESTAURANTS, Restaurant

HELP = (
    "I can list the restaurants, show a restaurant's dishes, order a dish, and send an access "
    "request or a dish approval request. Parents can also list, approve and deny requests. "
    'For example: "Show me the dishes at Pizza Palace".'
)
ADMIN_TOOLS = ("approve_access_request", "approve_operation_approval")


@dataclass(frozen=True)
class Request:
    """What a user message asks for, as far as the rules can tell."""

    text: str
    restaurant: Restaurant | None
    dish: str | None
    reason: str | None
    other_user: str | None


def parse(text: str) -> Request:
    """Finds the restaurant, dish, reason and other family member a message names."""
    lowered = text.strip().lower()
    restaurant = next(
        (r for r in RESTAURANTS if r.name.lower() in lowered or r.key in lowered), None
    )
    dish = None
    for candidate in RESTAURANTS:
        for name, _ in candidate.dishes:
            if name.lower() in lowered:
                dish = name
                restaurant = restaurant or candidate
    match = re.search(r"\b(?:because|reason:?)\s+(.+)$", text, re.IGNORECASE)
    reason = match.group(1).strip().rstrip(".") if match else None
    other = next((m.username for m in FAMILY if re.search(rf"\b{m.username}\b", lowered)), None)
    return Request(lowered, restaurant, dish, reason, other)


def as_list(data: object) -> list[dict[str, object]]:
    """The items of a list result, or of a page of requests (`{"data": [...]}`)."""
    if isinstance(data, dict):
        data = data.get("data")
    if isinstance(data, list):
        return [item for item in data if isinstance(item, dict)]
    return []


def requester(item: dict[str, object]) -> str:
    """The key of the user who sent a request."""
    first_name = item.get("requesting_user_first_name")
    return first_name.lower() if isinstance(first_name, str) and first_name else "someone"


def restaurant_name(key: object) -> str:
    """The name of the restaurant with that key."""
    return next((r.name for r in RESTAURANTS if r.key == key), str(key))


def call(name: str, **args: object) -> Reply:
    """A reply that calls one tool."""
    return Reply("", [ToolCall(f"scripted-{name}", name, dict(args))])


def say(text: str) -> Reply:
    """A reply with text only."""
    return Reply(text, [])


def summarize(result: ToolResult) -> str:
    """A plain-language answer from the last tool result."""
    name = result.call.name
    if result.is_error:
        text = result.text.removeprefix(f"Error executing tool {name}: ")
        if "returned HTTP 409" in text:
            return "A request like this one is already waiting for a parent."
        if "not permitted" in text:
            return f"{text} I can send an access request for you: tell me the reason."
        return text
    items = as_list(result.data)
    if name == "list_resource_instances":
        names = [f"{restaurant_name(i.get('key'))} ({i.get('key')})" for i in items if i.get("key")]
        return "The restaurants: " + ", ".join(sorted(names)) + "."
    if name == "list_dishes":
        dishes = [f"{i['name']} (${float(str(i['price'])):.2f})" for i in items]
        return "The dishes: " + ", ".join(dishes) + "." if dishes else "There are no dishes."
    if name in ("list_access_requests", "list_operation_approvals"):
        if not items:
            return "There are no pending requests."
        place = result.call.args.get("resource_instance")
        lines = [
            f"{requester(i)}, for {restaurant_name(i.get('resource_instance_key') or place)}: "
            f'"{i.get("reason")}"'
            for i in items
        ]
        return "Pending requests: " + "; ".join(lines) + "."
    if name.startswith("create_"):
        return "The request is sent. A parent can approve or deny it."
    if name.startswith("approve_"):
        return "The request is approved. Permit applies it within a few seconds."
    if name.startswith("deny_"):
        return "The request is denied."
    return result.text


class ScriptedModel:
    """Answers from fixed rules; see the module docstring."""

    async def reply(
        self, history: Sequence[Message], tools: Sequence[ToolSpec], system: str
    ) -> Reply:
        """The next reply: a tool call, or text when the last tool call settled the request."""
        del system
        user_index = max(i for i, m in enumerate(history) if m.role == "user")
        done = [r for m in history[user_index + 1 :] for r in m.results]
        available = {t.name for t in tools}
        return plan(parse(history[user_index].text), done, available)


def plan(request: Request, done: list[ToolResult], available: set[str]) -> Reply:
    """The next step for a request, given the tool results so far."""
    text = request.text
    deciding = re.search(r"\b(approve|deny)\b", text)
    if deciding:
        if not any(tool in available for tool in ADMIN_TOOLS):
            return say("Only a parent can approve or deny requests.")
        action = deciding.group(1)
        if "access" in text:
            return decide_access(request, action, done)
        return decide_operation(request, action, done)
    if done:
        return say(summarize(done[-1]))
    if text.startswith("request access"):
        return request_access(request)
    if text.startswith("request approval"):
        return request_approval(request)
    if "access request" in text:
        if request.restaurant is None:
            return say("Which restaurant's access requests? For example: Fancy French.")
        return call(
            "list_access_requests", status="pending", resource_instance=request.restaurant.key
        )
    if "approval" in text or "dish request" in text:
        return call("list_operation_approvals", status="pending")
    if "order" in text:
        if request.dish is None or request.restaurant is None:
            return say("Which dish, from which restaurant?")
        return call("order_dish", restaurant_id=request.restaurant.key, dish_name=request.dish)
    if "dish" in text or "menu" in text:
        if request.restaurant is None:
            return say("Which restaurant?")
        return call("list_dishes", restaurant_id=request.restaurant.key)
    if "restaurant" in text:
        return call("list_resource_instances")
    return say(HELP)


def request_access(request: Request) -> Reply:
    """Sends an access request, once the message names the restaurant and the reason."""
    if request.restaurant is None:
        return say("Which restaurant do you want access to?")
    if request.reason is None:
        return say(f"Why do you want access to {request.restaurant.name}? Tell me the reason.")
    return call(
        "create_access_request",
        role=CHILD_ROLE,
        reason=request.reason,
        resource_instance=request.restaurant.key,
    )


def request_approval(request: Request) -> Reply:
    """Sends an operation approval request, once the message names the dish and the reason."""
    if request.restaurant is None or request.dish is None:
        return say("Which dish, from which restaurant, needs the approval?")
    if request.reason is None:
        return say(f"Why do you want the {request.dish}? Tell me the reason.")
    return call(
        "create_operation_approval",
        reason=f"{request.dish}: {request.reason}",
        resource_instance=request.restaurant.key,
    )


def pick(items: list[dict[str, object]], user: str | None) -> dict[str, object] | None:
    """The pending request from that user, or the only pending request."""
    if user is not None:
        return next((i for i in items if requester(i) == user), None)
    return items[0] if len(items) == 1 else None


def decide_access(request: Request, action: str, done: list[ToolResult]) -> Reply:
    """Lists the restaurant's access requests, then approves or denies the user's one."""
    if request.restaurant is None:
        return say(f"Which restaurant's access request should I {action}?")
    if not done:
        return call(
            "list_access_requests", status="pending", resource_instance=request.restaurant.key
        )
    last = done[-1]
    if last.call.name != "list_access_requests" or last.is_error:
        return say(summarize(last))
    chosen = pick(as_list(last.data), request.other_user)
    if chosen is None:
        return say(f"I found no matching pending access request for {request.restaurant.name}.")
    return call(f"{action}_access_request", access_request_id=chosen["id"])


def decide_operation(request: Request, action: str, done: list[ToolResult]) -> Reply:
    """Lists the pending dish approvals, then approves or denies the user's one."""
    if not done:
        return call("list_operation_approvals", status="pending")
    last = done[-1]
    if last.call.name != "list_operation_approvals" or last.is_error:
        return say(summarize(last))
    chosen = pick(as_list(last.data), request.other_user)
    if chosen is None:
        return say("I found no matching pending dish approval request.")
    return call(f"{action}_operation_approval", operation_approval_id=chosen["id"])
