from typing import Any

import pytest
from permit import PermitConnectionError
from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    ToolCallPart,
    ToolReturnPart,
)
from pydantic_ai.models.function import AgentInfo, FunctionModel

from example.agent import (
    ADVICE_DENIED,
    DEMO_PORTFOLIO_ID,
    DISCLAIMER,
    INFORMATION_DENIED,
    PermitDeps,
    SecurityError,
    ask,
    classify_prompt_for_advice,
    classify_response_for_advice,
    filter_prompt,
)
from tests.conftest import FakePdp, deny_all

INFO_QUESTION = 'Which documents are there?'
ADVICE_QUESTION = 'Should I buy bonds?'


def tool_then_answer(tool_name: str, args: dict[str, Any]) -> tuple[FunctionModel, list[str]]:
    """A model that calls one tool, then answers with what the tool returned."""
    returns: list[str] = []

    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        last = messages[-1]
        if isinstance(last, ModelRequest):
            for part in last.parts:
                if isinstance(part, ToolReturnPart) and part.tool_name == tool_name:
                    returns.append(part.model_response_str())
                    answer = {'answer': 'Here it is.'}
                    return ModelResponse(parts=[ToolCallPart(info.output_tools[0].name, answer)])
        return ModelResponse(parts=[ToolCallPart(tool_name, args)])

    return FunctionModel(respond), returns


def answer_with(text: str) -> FunctionModel:
    def respond(_messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        return ModelResponse(parts=[ToolCallPart(info.output_tools[0].name, {'answer': text})])

    return FunctionModel(respond)


def never_called(_messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
    pytest.fail('The model must not see a question that prompt filtering refused')


@pytest.mark.parametrize(
    ('question', 'expected'),
    [
        ('Should I buy bonds?', True),
        ('Can you RECOMMEND a fund?', True),
        ("What's best for retirement?", True),
        ('What is a bond?', False),
        ('', False),
    ],
)
def test_classify_prompt_for_advice(question: str, expected: bool) -> None:
    assert classify_prompt_for_advice(question) is expected


@pytest.mark.parametrize(
    ('answer', 'expected'),
    [
        ('You should diversify.', True),
        ('A 60/40 allocation is common.', True),
        ('Your portfolio holds VTI 60%.', False),
        ('', False),
    ],
)
def test_classify_response_for_advice(answer: str, expected: bool) -> None:
    assert classify_response_for_advice(answer) is expected


async def test_filter_prompt_sends_the_classification(deps: PermitDeps, fake: FakePdp) -> None:
    assert await filter_prompt(deps.permit, 'user@example.com', ADVICE_QUESTION) is None
    assert await filter_prompt(deps.permit, 'user@example.com', INFO_QUESTION) is None

    assert [check.resource for check in fake.checks] == [
        {'type': 'financial_advice', 'attributes': {'is_ai_generated': True}},
        {'type': 'financial_advice', 'attributes': {'is_ai_generated': False}},
    ]
    assert {check.action for check in fake.checks} == {'receive'}


@pytest.mark.parametrize(
    ('question', 'reason'), [(ADVICE_QUESTION, ADVICE_DENIED), (INFO_QUESTION, INFORMATION_DENIED)]
)
async def test_filter_prompt_denied_gives_the_reason(
    deps: PermitDeps, fake: FakePdp, question: str, reason: str
) -> None:
    fake.decide = deny_all

    assert await filter_prompt(deps.permit, 'restricted@example.com', question) == reason


@pytest.mark.parametrize('error', [PermitConnectionError('PDP down'), TimeoutError()])
async def test_filter_prompt_fails_closed(
    deps: PermitDeps, fake: FakePdp, error: Exception
) -> None:
    fake.error = error

    with pytest.raises(SecurityError, match='Prompt filtering check failed'):
        await filter_prompt(deps.permit, 'user@example.com', ADVICE_QUESTION)


async def test_refused_question_never_reaches_the_model(deps: PermitDeps, fake: FakePdp) -> None:
    fake.decide = deny_all

    response = await ask(deps, ADVICE_QUESTION, FunctionModel(never_called))

    assert response.answer == ADVICE_DENIED
    assert not response.disclaimer_added
    assert fake.actions() == ['receive']


async def test_documents_are_filtered_by_classification(deps: PermitDeps, fake: FakePdp) -> None:
    fake.decide = lambda _u, action, resource: (
        (action == 'read' and resource['attributes']['classification'] == 'public')
        or action != 'read'
    )
    model, returns = tool_then_answer('access_financial_knowledge', {'doc_type': 'investment'})

    await ask(deps, INFO_QUESTION, model)

    reads = [check.resource for check in fake.checks if check.action == 'read']
    assert reads == [
        {
            'key': 'inv_001',
            'type': 'financial_document',
            'attributes': {'doc_type': 'investment', 'classification': 'confidential'},
        },
        {
            'key': 'inv_002',
            'type': 'financial_document',
            'attributes': {'doc_type': 'investment', 'classification': 'public'},
        },
    ]
    assert 'inv_002' in returns[0]
    assert 'inv_001' not in returns[0]


async def test_document_filtering_fails_closed(
    deps: PermitDeps, monkeypatch: pytest.MonkeyPatch
) -> None:
    model, _ = tool_then_answer('access_financial_knowledge', {})

    async def unreachable(*_args: object, **_kwargs: object) -> list[dict[str, Any]]:
        raise PermitConnectionError('PDP down')

    monkeypatch.setattr(deps.permit, 'filter_objects', unreachable)

    with pytest.raises(SecurityError, match='Document filtering failed'):
        await ask(deps, INFO_QUESTION, model)


@pytest.mark.parametrize('action', ['read', 'analyze', 'update'])
async def test_portfolio_action_is_checked(deps: PermitDeps, fake: FakePdp, action: str) -> None:
    model, returns = tool_then_answer(
        'manage_portfolio', {'action': action, 'portfolio_id': DEMO_PORTFOLIO_ID}
    )

    await ask(deps, INFO_QUESTION, model)

    portfolio_checks = [check for check in fake.checks if check.resource['type'] == 'portfolio']
    assert len(portfolio_checks) == 1
    assert portfolio_checks[0].action == action
    assert portfolio_checks[0].resource == {'type': 'portfolio', 'key': DEMO_PORTFOLIO_ID}
    assert DEMO_PORTFOLIO_ID in returns[0]
    assert not returns[0].startswith('Denied')


async def test_denied_portfolio_update_changes_nothing(deps: PermitDeps, fake: FakePdp) -> None:
    fake.decide = lambda _u, action, _r: action != 'update'
    model, returns = tool_then_answer(
        'manage_portfolio',
        {'action': 'update', 'portfolio_id': DEMO_PORTFOLIO_ID, 'change': 'sell everything'},
    )

    await ask(deps, INFO_QUESTION, model)

    assert returns[0].startswith('Denied: user@example.com may not update')
    assert deps.portfolios[DEMO_PORTFOLIO_ID].pending_changes == []


async def test_allowed_portfolio_update_is_submitted(deps: PermitDeps) -> None:
    model, _ = tool_then_answer(
        'manage_portfolio',
        {'action': 'update', 'portfolio_id': DEMO_PORTFOLIO_ID, 'change': 'sell VTI'},
    )

    await ask(deps, INFO_QUESTION, model)

    assert deps.portfolios[DEMO_PORTFOLIO_ID].pending_changes == ['sell VTI']


async def test_unknown_portfolio(deps: PermitDeps) -> None:
    model, returns = tool_then_answer('manage_portfolio', {'action': 'read', 'portfolio_id': 'x'})

    await ask(deps, INFO_QUESTION, model)

    assert returns == ['Portfolio x does not exist.']


async def test_disclaimer_added_when_the_policy_requires_it(
    deps: PermitDeps, fake: FakePdp
) -> None:
    response = await ask(deps, ADVICE_QUESTION, answer_with('You should diversify.'))

    assert response.answer == 'You should diversify.' + DISCLAIMER
    assert response.includes_advice
    assert response.disclaimer_added
    assert fake.checks[-1].action == 'requires_disclaimer'
    assert fake.checks[-1].resource == {
        'type': 'financial_response',
        'attributes': {'contains_advice': True},
    }


async def test_no_disclaimer_when_the_policy_does_not_require_it(
    deps: PermitDeps, fake: FakePdp
) -> None:
    fake.decide = lambda _u, action, _r: action != 'requires_disclaimer'

    response = await ask(deps, INFO_QUESTION, answer_with('Your portfolio holds VTI.'))

    assert response.answer == 'Your portfolio holds VTI.'
    assert not response.includes_advice
    assert not response.disclaimer_added
    assert fake.checks[-1].resource['attributes'] == {'contains_advice': False}


async def test_response_enforcement_fails_closed(deps: PermitDeps, fake: FakePdp) -> None:
    def fail_on_disclaimer(_u: str, action: str, _r: dict[str, Any]) -> bool:
        if action == 'requires_disclaimer':
            raise PermitConnectionError('PDP down')
        return True

    fake.decide = fail_on_disclaimer

    with pytest.raises(SecurityError, match='Response enforcement check failed'):
        await ask(deps, INFO_QUESTION, answer_with('anything'))
