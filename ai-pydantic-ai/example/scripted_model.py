"""A scripted stand-in for the LLM, used when no Anthropic API key is set.

It calls the agent's tools the way a model would, from keywords in the question, then answers
from what the tools returned. The tools, the output validator and every Permit check run exactly
as they do with a real model, so the example shows the policy's decisions without an LLM account.
It understands only the demo questions in `main.py`.
"""

import json

from pydantic_ai.messages import (
    ModelMessage,
    ModelRequest,
    ModelResponse,
    TextPart,
    ToolCallPart,
    ToolReturnPart,
    UserPromptPart,
)
from pydantic_ai.models.function import AgentInfo, FunctionModel

from example.agent import DEMO_PORTFOLIO_ID, PortfolioAction

DOC_TYPES = ('investment', 'tax', 'retirement')
GENERIC_ADVICE = (
    'For a beginner, consider a diversified, low-cost index fund strategy and keep an '
    'emergency fund in cash.'
)


def _question(messages: list[ModelMessage]) -> str:
    for message in messages:
        if isinstance(message, ModelRequest):
            for part in message.parts:
                if isinstance(part, UserPromptPart) and isinstance(part.content, str):
                    return part.content
    msg = 'The scripted model got no text question'
    raise ValueError(msg)


def _portfolio_action(question: str) -> PortfolioAction:
    if any(word in question for word in ('update', 'rebalance', 'move')):
        return 'update'
    if 'analy' in question:
        return 'analyze'
    return 'read'


def _tool_calls(question: str) -> list[ToolCallPart]:
    lowered = question.lower()
    calls: list[ToolCallPart] = []
    if 'document' in lowered:
        doc_type = next((t for t in DOC_TYPES if t in lowered), None)
        calls.append(ToolCallPart('access_financial_knowledge', {'doc_type': doc_type}))
    if 'portfolio' in lowered:
        args: dict[str, str] = {
            'action': _portfolio_action(lowered),
            'portfolio_id': DEMO_PORTFOLIO_ID,
        }
        if args['action'] == 'update':
            args['change'] = 'move 10% from VTI to BND'
        calls.append(ToolCallPart('manage_portfolio', args))
    return calls


def _summarize(returns: list[ToolReturnPart]) -> str:
    lines: list[str] = []
    for part in returns:
        if part.tool_name == 'access_financial_knowledge':
            docs = json.loads(part.model_response_str())
            if docs:
                lines.extend(
                    f'{doc["id"]} ({doc["classification"]}): {doc["content"]}' for doc in docs
                )
            else:
                lines.append('No documents you may read match the question.')
        else:
            lines.append(part.model_response_str())
    return '\n'.join(lines)


def scripted_advisor(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
    """Answer like a tool-using model: call the tools first, then give the final answer."""
    question = _question(messages)
    last = messages[-1]
    returns = (
        [part for part in last.parts if isinstance(part, ToolReturnPart)]
        if isinstance(last, ModelRequest)
        else []
    )
    if not returns:
        calls = _tool_calls(question)
        if calls:
            return ModelResponse(parts=calls)
    answer = _summarize(returns) if returns else GENERIC_ADVICE
    if not info.output_tools:
        return ModelResponse(parts=[TextPart(answer)])
    return ModelResponse(parts=[ToolCallPart(info.output_tools[0].name, {'answer': answer})])


def scripted_model() -> FunctionModel:
    """The stand-in model."""
    return FunctionModel(scripted_advisor, model_name='scripted-advisor')
