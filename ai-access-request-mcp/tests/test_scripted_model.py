import pytest

from app.agent import CHILD_TOOLS, Message, Reply, ToolCall, ToolResult, ToolSpec
from app.scripted_model import ScriptedModel, parse, plan, summarize

PARENT = {
    "list_resource_instances",
    "list_access_requests",
    "approve_access_request",
    "deny_access_request",
    "list_operation_approvals",
    "approve_operation_approval",
    "deny_operation_approval",
    "list_dishes",
    "order_dish",
}
CHILD = set(CHILD_TOOLS)


def calls(reply: Reply) -> list[tuple[str, dict[str, object]]]:
    return [(c.name, c.args) for c in reply.tool_calls]


def result(name: str, data: object = None, text: str = "", *, error: bool = False, **args: object):
    return ToolResult(ToolCall("id", name, dict(args)), text, error, data)


@pytest.mark.parametrize(
    ("message", "expected"),
    [
        ("Which restaurants are there?", [("list_resource_instances", {})]),
        (
            "Show me the dishes at Fancy French",
            [("list_dishes", {"restaurant_id": "fancy-french"})],
        ),
        (
            "Order the pepperoni pizza",
            [("order_dish", {"restaurant_id": "pizza-palace", "dish_name": "Pepperoni Pizza"})],
        ),
        (
            "Request access to Sushi World because I love sushi.",
            [
                (
                    "create_access_request",
                    {
                        "role": "child-can-view",
                        "reason": "I love sushi",
                        "resource_instance": "sushi-world",
                    },
                )
            ],
        ),
        (
            "Request approval for the Deluxe Burger because it is Friday",
            [
                (
                    "create_operation_approval",
                    {
                        "reason": "Deluxe Burger: it is Friday",
                        "resource_instance": "burger-bonanza",
                    },
                )
            ],
        ),
    ],
)
def test_child_requests_become_tool_calls(message: str, expected: list[object]) -> None:
    assert calls(plan(parse(message), [], CHILD)) == expected


@pytest.mark.parametrize(
    ("message", "answer"),
    [
        ("Request access to Fancy French", "Why do you want access to Fancy French?"),
        ("Request access please", "Which restaurant do you want access to?"),
        ("Request approval for something nice", "Which dish, from which restaurant"),
        ("Order something", "Which dish, from which restaurant?"),
        ("Show me the dishes", "Which restaurant?"),
        ("Hello", "I can list the restaurants"),
        ("Approve rose's access request for Fancy French", "Only a parent can approve"),
    ],
)
def test_incomplete_or_unknown_requests_get_a_question(message: str, answer: str) -> None:
    reply = plan(parse(message), [], CHILD)
    assert reply.tool_calls == []
    assert reply.text.startswith(answer)


def test_a_parent_lists_access_requests_per_restaurant() -> None:
    reply = plan(parse("Show the access requests for Sushi World"), [], PARENT)
    assert calls(reply) == [
        ("list_access_requests", {"status": "pending", "resource_instance": "sushi-world"})
    ]


def test_approving_lists_first_then_approves_the_named_users_request() -> None:
    request = parse("Approve henry's access request for Fancy French")
    first = plan(request, [], PARENT)
    assert calls(first) == [
        ("list_access_requests", {"status": "pending", "resource_instance": "fancy-french"})
    ]
    pending = {
        "data": [
            {"id": "r-rose", "requesting_user_first_name": "Rose"},
            {"id": "r-henry", "requesting_user_first_name": "Henry"},
        ]
    }
    second = plan(request, [result("list_access_requests", pending)], PARENT)
    assert calls(second) == [("approve_access_request", {"access_request_id": "r-henry"})]


def test_denying_a_dish_request() -> None:
    request = parse("Deny the dish request")
    assert calls(plan(request, [], PARENT)) == [("list_operation_approvals", {"status": "pending"})]
    only = {"data": [{"id": "op-1", "requesting_user_first_name": "Henry"}]}
    second = plan(request, [result("list_operation_approvals", only)], PARENT)
    assert calls(second) == [("deny_operation_approval", {"operation_approval_id": "op-1"})]


def test_approving_with_nothing_pending_says_so() -> None:
    request = parse("Approve henry's dish request")
    reply = plan(request, [result("list_operation_approvals", {"data": []})], PARENT)
    assert reply.text == "I found no matching pending dish approval request."


def test_after_the_tool_the_model_summarizes() -> None:
    dishes = [{"name": "Fries", "price": 3.49}, {"name": "Classic Burger", "price": 7.99}]
    reply = plan(parse("dishes at Burger Bonanza"), [result("list_dishes", dishes)], CHILD)
    assert reply.text == "The dishes: Fries ($3.49), Classic Burger ($7.99)."


@pytest.mark.parametrize(
    ("tool_result", "text"),
    [
        (
            result(
                "list_dishes",
                text="Error executing tool list_dishes: Access denied. You are not permitted.",
                error=True,
            ),
            "Access denied. You are not permitted. I can send an access request for you: "
            "tell me the reason.",
        ),
        (
            result(
                "create_access_request",
                text="Error executing tool create_access_request: Permit API call to create "
                "access request returned HTTP 409: Conflict",
                error=True,
            ),
            "A request like this one is already waiting for a parent.",
        ),
        (
            result("list_resource_instances", [{"key": "sushi-world"}, {"key": "pizza-palace"}]),
            "The restaurants: Pizza Palace (pizza-palace), Sushi World (sushi-world).",
        ),
        (result("list_dishes", []), "There are no dishes."),
        (result("list_access_requests", {"data": []}), "There are no pending requests."),
        (
            result(
                "list_access_requests",
                {"data": [{"requesting_user_first_name": "Henry", "reason": "hungry"}]},
                resource_instance="fancy-french",
            ),
            'Pending requests: henry, for Fancy French: "hungry".',
        ),
        (
            result("create_access_request", {"status": "created"}),
            "The request is sent. A parent can approve or deny it.",
        ),
        (
            result("approve_access_request", {"status": "approved"}),
            "The request is approved. Permit applies it within a few seconds.",
        ),
        (result("deny_operation_approval", {"status": "denied"}), "The request is denied."),
        (result("order_dish", text="Order placed: Fries ($3.49)."), "Order placed: Fries ($3.49)."),
    ],
)
def test_summaries(tool_result: ToolResult, text: str) -> None:
    assert summarize(tool_result) == text


async def test_the_model_reads_the_last_user_message_and_the_results_after_it() -> None:
    history = [
        Message("user", "Which restaurants are there?"),
        Message("assistant", tool_calls=[ToolCall("1", "list_resource_instances", {})]),
        Message("tool", results=[result("list_resource_instances", [{"key": "fancy-french"}])]),
        Message("assistant", "The restaurants: Fancy French (fancy-french)."),
        Message("user", "Show me the dishes at Fancy French"),
    ]
    tools = [ToolSpec(name, "", {}) for name in CHILD]
    reply = await ScriptedModel().reply(history, tools, "system")
    assert calls(reply) == [("list_dishes", {"restaurant_id": "fancy-french"})]
