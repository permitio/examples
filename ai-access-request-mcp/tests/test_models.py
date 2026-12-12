import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from google.genai import types
from pydantic import SecretStr

from app.agent import Message, ToolCall, ToolResult, ToolSpec
from app.models import GeminiModel, OllamaModel, gemini_contents, make_model, ollama_messages
from app.scripted_model import ScriptedModel
from tests.fakes import make_settings

CALL = ToolCall("c1", "list_dishes", {"restaurant_id": "pizza-palace"})
HISTORY = [
    Message("user", "dishes at Pizza Palace"),
    Message("assistant", "Let me look.", [CALL]),
    Message("tool", results=[ToolResult(CALL, "Access denied.", True)]),
]
TOOLS = [ToolSpec("list_dishes", "Lists dishes.", {"type": "object", "properties": {}})]


def test_gemini_contents() -> None:
    user, model, tool = gemini_contents(HISTORY)
    assert user.parts
    assert model.parts
    assert tool.parts
    assert (user.role, user.parts[0].text) == ("user", "dishes at Pizza Palace")
    assert model.role == "model"
    assert model.parts[0].text == "Let me look."
    assert model.parts[1].function_call == types.FunctionCall(
        id="c1", name="list_dishes", args={"restaurant_id": "pizza-palace"}
    )
    response = tool.parts[0].function_response
    assert response is not None
    assert (tool.role, response.name, response.response) == (
        "user",
        "list_dishes",
        {"error": "Access denied."},
    )


def test_gemini_gets_its_own_content_back_with_thought_signatures() -> None:
    raw = types.Content(role="model", parts=[types.Part(thought_signature=b"sig", text="hi")])
    assert gemini_contents([Message("assistant", "hi", raw=raw)]) == [raw]


class FakeGenai:
    """The part of genai.Client the model uses: client.aio.models.generate_content."""

    def __init__(self, response: types.GenerateContentResponse) -> None:
        self.response = response
        self.kwargs: dict[str, Any] = {}
        self.aio = SimpleNamespace(models=SimpleNamespace(generate_content=self.generate_content))

    async def generate_content(self, **kwargs: Any) -> types.GenerateContentResponse:
        self.kwargs = kwargs
        return self.response


async def test_gemini_reply_has_text_without_thoughts_and_the_calls() -> None:
    content = types.Content(
        role="model",
        parts=[
            types.Part(text="thinking...", thought=True),
            types.Part(text="Checking."),
            types.Part(function_call=types.FunctionCall(name="list_dishes", args={"a": "b"})),
        ],
    )
    client = FakeGenai(types.GenerateContentResponse(candidates=[types.Candidate(content=content)]))
    reply = await GeminiModel(client, "gemini-test").reply(HISTORY, TOOLS, "be nice")  # ty: ignore[invalid-argument-type]

    assert reply.text == "Checking."
    assert reply.tool_calls == [ToolCall("call-0", "list_dishes", {"a": "b"})]
    assert reply.raw is content
    config = client.kwargs["config"]
    assert client.kwargs["model"] == "gemini-test"
    assert config.system_instruction == "be nice"
    [declaration] = config.tools[0].function_declarations
    assert declaration.parameters_json_schema == TOOLS[0].parameters


def test_ollama_messages() -> None:
    assert ollama_messages(HISTORY) == [
        {"role": "user", "content": "dishes at Pizza Palace"},
        {
            "role": "assistant",
            "content": "Let me look.",
            "tool_calls": [
                {
                    "function": {
                        "name": "list_dishes",
                        "arguments": {"restaurant_id": "pizza-palace"},
                    }
                }
            ],
        },
        {"role": "tool", "tool_name": "list_dishes", "content": "Access denied."},
    ]


async def test_ollama_reply() -> None:
    seen: dict[str, Any] = {}

    def answer(request: httpx.Request) -> httpx.Response:
        seen.update(json.loads(request.content), path=request.url.path)
        message = {
            "content": "",
            "tool_calls": [
                {"function": {"name": "list_dishes", "arguments": {"restaurant_id": "x"}}},
                {"function": {"name": "order_dish", "arguments": '{"dish_name": "Fries"}'}},
            ],
        }
        return httpx.Response(200, json={"message": message})

    model = OllamaModel("http://ollama.test", "qwen3:8b", httpx.MockTransport(answer))
    reply = await model.reply(HISTORY, TOOLS, "system text")

    assert seen["path"] == "/api/chat"
    assert (seen["model"], seen["stream"]) == ("qwen3:8b", False)
    assert seen["messages"][0] == {"role": "system", "content": "system text"}
    assert seen["tools"][0]["function"]["name"] == "list_dishes"
    assert reply.tool_calls == [
        ToolCall("call-0", "list_dishes", {"restaurant_id": "x"}),
        ToolCall("call-1", "order_dish", {"dish_name": "Fries"}),
    ]


async def test_ollama_errors_name_the_server() -> None:
    model = OllamaModel(
        "http://ollama.test",
        "missing",
        httpx.MockTransport(lambda _: httpx.Response(404, text="model not found")),
    )
    with pytest.raises(RuntimeError, match=r"Ollama at http://ollama.test answered 404"):
        await model.reply(HISTORY, TOOLS, "")


def test_without_a_gemini_key_the_scripted_model_answers(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    assert settings.provider == "scripted"
    assert isinstance(make_model(settings), ScriptedModel)


def test_with_a_gemini_key_gemini_answers(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, gemini_api_key=SecretStr("g-key"))
    assert settings.provider == "gemini"
    assert isinstance(make_model(settings), GeminiModel)


def test_ollama_when_asked(tmp_path: Path) -> None:
    assert isinstance(make_model(make_settings(tmp_path, model_provider="ollama")), OllamaModel)


def test_gemini_without_a_key_fails_with_a_clear_message(tmp_path: Path) -> None:
    with pytest.raises(RuntimeError, match="GEMINI_API_KEY is empty"):
        make_model(make_settings(tmp_path, model_provider="gemini"))
