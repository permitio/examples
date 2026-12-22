import asyncio
import socket
from typing import Any

import pytest
from anthropic import AsyncAnthropic
from permit import Permit, PermitConnectionError
from pydantic_ai.models.anthropic import AnthropicModel
from pydantic_ai.models.function import FunctionModel

from example import main as cli
from example.agent import ADVICE_DENIED, DISCLAIMER, PermitDeps, ask, demo_portfolios
from example.settings import Settings
from tests.conftest import FakePdp


def settings(**overrides: str) -> Settings:
    return Settings(permit_api_key='test-key', **overrides)  # ty: ignore[invalid-argument-type]


def test_scripted_model_without_an_anthropic_key(capsys: Any) -> None:
    model = cli.choose_model(settings(anthropic_api_key=''))

    assert isinstance(model, FunctionModel)
    assert 'ANTHROPIC_API_KEY is not set' in capsys.readouterr().out


def test_configured_model_gets_the_key_from_the_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv('ANTHROPIC_API_KEY', raising=False)

    model = cli.choose_model(settings(anthropic_api_key='set', agent_model='anthropic:x'))

    assert isinstance(model, AnthropicModel)
    assert model.model_name == 'x'
    assert isinstance(model.client, AsyncAnthropic)
    assert model.client.api_key == 'set'


def test_other_providers_are_used_as_configured() -> None:
    assert cli.choose_model(settings(agent_model='openai:y')) == 'openai:y'


def scripted() -> FunctionModel:
    model = cli.choose_model(settings())
    assert isinstance(model, FunctionModel)
    return model


async def test_scripted_advice_gets_the_disclaimer(deps: PermitDeps) -> None:
    response = await ask(deps, cli.DEMO_QUESTIONS[0], scripted())

    assert response.answer.endswith(DISCLAIMER)
    assert response.disclaimer_added


@pytest.mark.parametrize(
    ('question', 'action', 'text'),
    [
        (cli.DEMO_QUESTIONS[1], 'read', 'inv_002 (public)'),
        (cli.DEMO_QUESTIONS[2], 'read', 'holds VTI 60%'),
        (cli.DEMO_QUESTIONS[3], 'update', 'Update submitted'),
    ],
)
async def test_scripted_questions_use_the_tools(
    deps: PermitDeps, fake: FakePdp, question: str, action: str, text: str
) -> None:
    response = await ask(deps, question, scripted())

    assert text in response.answer
    assert action in fake.actions()


async def test_run_prints_every_user_and_answer(
    pdp: tuple[Permit, FakePdp], monkeypatch: pytest.MonkeyPatch, capsys: Any
) -> None:
    fake = pdp[1]
    fake.decide = lambda user, action, _r: (
        not (user == 'restricted@example.com' and action != 'read')
    )
    monkeypatch.setattr(cli, 'Permit', lambda **_kwargs: pdp[0])

    code = await cli.run(
        ['user@example.com', 'restricted@example.com'], cli.DEMO_QUESTIONS[:1], settings()
    )

    out = capsys.readouterr().out
    assert code == 0
    assert '=== user@example.com' in out
    assert '=== restricted@example.com' in out
    assert f'A: {ADVICE_DENIED}' in out
    assert 'disclaimer_added=True' in out


async def test_run_stops_when_a_check_cannot_be_made(
    pdp: tuple[Permit, FakePdp], monkeypatch: pytest.MonkeyPatch, capsys: Any
) -> None:
    pdp[1].error = PermitConnectionError('PDP down')
    monkeypatch.setattr(cli, 'Permit', lambda **_kwargs: pdp[0])

    code = await cli.run(['user@example.com'], cli.DEMO_QUESTIONS[:1], settings())

    assert code == 1
    assert 'Security check failed: Prompt filtering check failed' in capsys.readouterr().err


async def test_run_stops_when_the_pdp_never_answers(
    monkeypatch: pytest.MonkeyPatch, capsys: Any
) -> None:
    monkeypatch.setattr(cli, 'PDP_TIMEOUT_SECONDS', 1)
    # It accepts connections and nothing reads them.
    with socket.create_server(('127.0.0.1', 0)) as hung_pdp:
        url = f'http://127.0.0.1:{hung_pdp.getsockname()[1]}'
        async with asyncio.timeout(10):
            code = await cli.run(
                ['user@example.com'], cli.DEMO_QUESTIONS[:1], settings(pdp_url=url)
            )

    output = capsys.readouterr()
    assert code == 1
    assert 'Security check failed: Prompt filtering check failed' in output.err
    assert 'A: ' not in output.out


def test_demo_portfolios_are_fresh_each_time() -> None:
    first = demo_portfolios()
    first['growth-portfolio'].pending_changes.append('x')

    assert demo_portfolios()['growth-portfolio'].pending_changes == []
