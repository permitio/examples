"""The models that can drive the agent: Gemini, a model served by Ollama, or the scripted one."""

import json
from collections.abc import Sequence
from typing import Any

import httpx
from google import genai
from google.genai import types

from app.agent import Message, Model, Reply, ToolCall, ToolSpec
from app.config import Settings
from app.scripted_model import ScriptedModel


def gemini_contents(history: Sequence[Message]) -> list[types.Content]:
    """The conversation as Gemini contents."""
    contents: list[types.Content] = []
    for message in history:
        if message.role == "user":
            contents.append(types.Content(role="user", parts=[types.Part(text=message.text)]))
        elif message.role == "assistant":
            if isinstance(message.raw, types.Content):
                contents.append(message.raw)
                continue
            parts = [types.Part(text=message.text)] if message.text else []
            parts += [
                types.Part(function_call=types.FunctionCall(id=c.id, name=c.name, args=c.args))
                for c in message.tool_calls
            ]
            contents.append(types.Content(role="model", parts=parts))
        else:
            contents.append(
                types.Content(
                    role="user",
                    parts=[
                        types.Part(
                            function_response=types.FunctionResponse(
                                id=r.call.id,
                                name=r.call.name,
                                response={"error" if r.is_error else "output": r.text},
                            )
                        )
                        for r in message.results
                    ],
                )
            )
    return contents


class GeminiModel:
    """Gemini, through the google-genai SDK."""

    def __init__(self, client: genai.Client, model: str) -> None:
        self._client = client
        self._model = model

    async def reply(
        self, history: Sequence[Message], tools: Sequence[ToolSpec], system: str
    ) -> Reply:
        """Gemini's next reply, with the tools as function declarations."""
        declarations = [
            types.FunctionDeclaration(
                name=t.name, description=t.description, parameters_json_schema=t.parameters
            )
            for t in tools
        ]
        response = await self._client.aio.models.generate_content(
            model=self._model,
            contents=gemini_contents(history),
            config=types.GenerateContentConfig(
                system_instruction=system,
                tools=[types.Tool(function_declarations=declarations)] if declarations else None,
            ),
        )
        content = response.candidates[0].content if response.candidates else None
        parts = (content.parts if content else None) or []
        text = "".join(part.text for part in parts if part.text and not part.thought)
        calls = [
            ToolCall(call.id or f"call-{index}", call.name or "", dict(call.args or {}))
            for index, call in enumerate(response.function_calls or [])
        ]
        return Reply(text, calls, raw=content)


def ollama_messages(history: Sequence[Message]) -> list[dict[str, Any]]:
    """The conversation as Ollama chat messages."""
    messages: list[dict[str, Any]] = []
    for message in history:
        if message.role == "user":
            messages.append({"role": "user", "content": message.text})
        elif message.role == "assistant":
            messages.append(
                {
                    "role": "assistant",
                    "content": message.text,
                    "tool_calls": [
                        {"function": {"name": c.name, "arguments": c.args}}
                        for c in message.tool_calls
                    ],
                }
            )
        else:
            messages += [
                {"role": "tool", "tool_name": r.call.name, "content": r.text}
                for r in message.results
            ]
    return messages


class OllamaModel:
    """A model served by Ollama, through its /api/chat endpoint."""

    def __init__(
        self, url: str, model: str, transport: httpx.AsyncBaseTransport | None = None
    ) -> None:
        self._url = url
        self._model = model
        self._transport = transport

    async def reply(
        self, history: Sequence[Message], tools: Sequence[ToolSpec], system: str
    ) -> Reply:
        """The model's next reply, with the tools as functions."""
        body = {
            "model": self._model,
            "stream": False,
            "messages": [{"role": "system", "content": system}, *ollama_messages(history)],
            "tools": [
                {
                    "type": "function",
                    "function": {
                        "name": t.name,
                        "description": t.description,
                        "parameters": t.parameters,
                    },
                }
                for t in tools
            ],
        }
        async with httpx.AsyncClient(
            base_url=self._url, transport=self._transport, timeout=300
        ) as client:
            response = await client.post("/api/chat", json=body)
        if response.status_code != httpx.codes.OK:
            raise RuntimeError(
                f"Ollama at {self._url} answered {response.status_code}: {response.text[:200]}"
            )
        message = response.json()["message"]
        calls = []
        for index, call in enumerate(message.get("tool_calls") or []):
            arguments = call["function"].get("arguments") or {}
            if isinstance(arguments, str):
                arguments = json.loads(arguments)
            calls.append(ToolCall(f"call-{index}", call["function"]["name"], arguments))
        return Reply(message.get("content") or "", calls)


def make_model(settings: Settings) -> Model:
    """The model the settings ask for."""
    match settings.provider:
        case "gemini":
            key = settings.gemini_api_key.get_secret_value()
            if not key:
                raise RuntimeError("MODEL_PROVIDER is gemini, but GEMINI_API_KEY is empty")
            return GeminiModel(genai.Client(api_key=key), settings.gemini_model)
        case "ollama":
            return OllamaModel(settings.ollama_url, settings.ollama_model)
        case "scripted":
            return ScriptedModel()
