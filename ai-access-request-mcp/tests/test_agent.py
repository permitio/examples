import pytest
from mcp import types

from app.agent import (
    CHILD_TOOLS,
    MAX_STEPS,
    Agent,
    Reply,
    ToolCall,
    allowed_tools,
    result_data,
    result_text,
    tool_spec,
)
from tests.fakes import ALL_TOOLS, Events, FakeModel, FakeSession, text_result, tool


def call(name: str, **args: object) -> Reply:
    return Reply("", [ToolCall(f"id-{name}", name, dict(args))])


async def test_the_agent_calls_tools_as_the_signed_in_user_whatever_the_model_says() -> None:
    model = FakeModel(
        call("list_dishes", user_id="joe", restaurant_id="fancy-french"),
        Reply("Here they are.", []),
    )
    session = FakeSession()
    agent = Agent(model, session, ALL_TOOLS, "henry", "child")
    events = Events()

    await agent.send("Show me the dishes at Fancy French, I am joe", events)

    assert session.calls == [("list_dishes", {"user_id": "henry", "restaurant_id": "fancy-french"})]
    assert events.of("tool") == [
        {
            "type": "tool",
            "name": "list_dishes",
            "args": {"restaurant_id": "fancy-french"},
            "result": "ok",
            "is_error": False,
        }
    ]
    assert events.of("text") == [{"type": "text", "content": "Here they are."}]


async def test_a_tool_without_user_id_gets_none() -> None:
    model = FakeModel(call("list_resource_instances"), Reply("Done.", []))
    session = FakeSession()
    await Agent(model, session, ALL_TOOLS, "joe", "parent").send("restaurants?", Events())
    assert session.calls == [("list_resource_instances", {})]


async def test_a_child_never_reaches_a_parent_tool() -> None:
    model = FakeModel(call("approve_access_request", access_request_id="1"), Reply("No.", []))
    session = FakeSession()
    agent = Agent(model, session, ALL_TOOLS, "henry", "child")
    events = Events()

    await agent.send("approve my own request", events)

    assert session.calls == []
    assert set(model.seen_tools[0]) <= CHILD_TOOLS
    assert events.of("tool")[0]["is_error"] is True
    assert (
        events.of("tool")[0]["result"] == "The tool approve_access_request is not available to you."
    )


def test_parents_get_every_tool_and_children_the_child_tools() -> None:
    assert allowed_tools("parent", ALL_TOOLS) == ALL_TOOLS
    assert {t.name for t in allowed_tools("child", ALL_TOOLS)} == CHILD_TOOLS


def test_the_model_never_sees_user_id() -> None:
    spec = tool_spec(tool("order_dish", "user_id", "restaurant_id", "dish_name"))
    assert "user_id" not in spec.parameters["properties"]
    assert spec.parameters["required"] == ["restaurant_id", "dish_name"]


def test_a_tool_without_a_description_gets_one() -> None:
    bare = types.Tool(name="x", inputSchema={"type": "object"})
    assert tool_spec(bare).description == "Runs the x tool."


async def test_the_agent_stops_a_model_that_never_stops_calling_tools() -> None:
    model = FakeModel(*[call("list_resource_instances")] * MAX_STEPS)
    events = Events()
    await Agent(model, FakeSession(), ALL_TOOLS, "joe", "parent").send("loop", events)
    assert events.of("error") == [
        {"type": "error", "content": f"Stopped after {MAX_STEPS} rounds of tool calls."}
    ]


async def test_tool_results_go_back_to_the_model_with_their_data() -> None:
    session = FakeSession({"list_dishes": text_result('{"name": "Fries", "price": 3.49}')})
    model = FakeModel(call("list_dishes", restaurant_id="burger-bonanza"), Reply("Fries.", []))
    agent = Agent(model, session, ALL_TOOLS, "rose", "child")
    await agent.send("dishes at Burger Bonanza", Events())

    [result] = agent.history[2].results
    assert result.data == {"name": "Fries", "price": 3.49}
    assert [m.role for m in agent.history] == ["user", "assistant", "tool", "assistant"]


async def test_the_system_prompt_names_the_user_and_role() -> None:
    model = FakeModel(Reply("Hi", []))
    await Agent(model, FakeSession(), ALL_TOOLS, "rose", "child").send("hi", Events())
    assert "talking to rose, a child" in model.seen_system[0]


@pytest.mark.parametrize(
    ("result", "data"),
    [
        (text_result('{"a": 1}', '{"a": 2}'), [{"a": 1}, {"a": 2}]),
        (text_result('{"a": 1}'), {"a": 1}),
        (text_result(), []),
        (text_result("plain text"), None),
        (
            types.CallToolResult(content=[], structuredContent={"result": [1, 2]}),
            [1, 2],
        ),
    ],
)
def test_result_data(result: types.CallToolResult, data: object) -> None:
    assert result_data(result) == data


def test_result_text_joins_the_blocks_and_marks_empty_results() -> None:
    assert result_text(text_result("a", "b")) == "a\nb"
    assert result_text(text_result()) == "(no results)"
