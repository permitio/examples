"""A PydanticAI financial advisor agent whose four security perimeters ask Permit.io.

1. Prompt filtering (`filter_prompt`): runs before the model sees the question. A question that
   asks for advice needs `receive` on AI-generated `financial_advice`.
2. Data protection (`access_financial_knowledge` tool): the knowledge base returns only the
   documents the user may `read`, filtered in one bulk check with `permit.filter_objects()`.
3. Secure external access (`manage_portfolio` tool): checks the action on the `portfolio` before
   the agent changes or reads it.
4. Response enforcement (`validate_financial_response` output validator): checks
   `requires_disclaimer` on the answer and adds the disclaimer when the policy says so.

The model never decides whether a check runs: perimeters 1 and 4 run in code around the model,
and perimeters 2 and 3 run inside the only tools that reach the data and the portfolio.
"""

from dataclasses import dataclass, field
from typing import Any, Literal

from permit import Permit, PermitConnectionError
from pydantic import BaseModel, Field
from pydantic_ai import Agent, RunContext
from pydantic_ai.models import Model

ADVICE_DENIED = 'User has not opted in to receive AI-generated financial advice'
INFORMATION_DENIED = 'User does not have permission to access this information'
DISCLAIMER = (
    '\n\nIMPORTANT DISCLAIMER: This is AI-generated financial advice. This information is for '
    'educational purposes only and should not be considered as professional financial advice. '
    'Always consult with a qualified financial advisor before making investment decisions.'
)

type Classification = Literal['public', 'restricted', 'confidential']
type PortfolioAction = Literal['read', 'analyze', 'update']


class SecurityError(Exception):
    """A permission check could not be made, so the agent refuses to go on."""


class FinancialDocument(BaseModel):
    """A document in the knowledge base, with the classification the policy matches on."""

    id: str
    type: str = Field(description="Document type, such as 'investment', 'tax' or 'retirement'")
    content: str
    classification: Classification


class FinancialResponse(BaseModel):
    """The agent's answer, with what response enforcement did to it."""

    answer: str
    includes_advice: bool = Field(
        default=False, description='Whether response enforcement classified the answer as advice'
    )
    disclaimer_added: bool = Field(
        default=False, description='Whether response enforcement added the disclaimer'
    )


@dataclass
class Portfolio:
    """An investment portfolio in the stand-in for an external portfolio system."""

    holdings: dict[str, int]
    pending_changes: list[str] = field(default_factory=list[str])


@dataclass
class PermitDeps:
    """What every tool and the output validator get: the Permit client and the user."""

    permit: Permit
    user_id: str
    portfolios: dict[str, Portfolio]


KNOWLEDGE_BASE: tuple[FinancialDocument, ...] = (
    FinancialDocument(
        id='inv_001',
        type='investment',
        content='Tech Growth Fund performance analysis shows a 15% year-over-year return.',
        classification='confidential',
    ),
    FinancialDocument(
        id='tax_001',
        type='tax',
        content='Tax optimization strategies for high-income investors.',
        classification='restricted',
    ),
    FinancialDocument(
        id='ret_001',
        type='retirement',
        content='401(k) contribution strategies and employer matching.',
        classification='public',
    ),
    FinancialDocument(
        id='inv_002',
        type='investment',
        content='ESG fund analysis and sustainable investment opportunities.',
        classification='public',
    ),
)

DEMO_PORTFOLIO_ID = 'growth-portfolio'


def demo_portfolios() -> dict[str, Portfolio]:
    """The portfolio system's starting state."""
    return {DEMO_PORTFOLIO_ID: Portfolio(holdings={'VTI': 60, 'BND': 30, 'CASH': 10})}


def classify_prompt_for_advice(question: str) -> bool:
    """Keyword stand-in for a classifier: does the question ask for financial advice?

    Args:
        question: The user's question.

    Returns:
        True when the question asks for advice, False when it asks for information.
    """
    advice_keywords = (
        'should i',
        'recommend',
        'advice',
        'suggest',
        'help me',
        "what's best",
        'what is best',
        'better option',
    )
    question_lower = question.lower()
    return any(keyword in question_lower for keyword in advice_keywords)


def classify_response_for_advice(response_text: str) -> bool:
    """Keyword stand-in for a classifier: does the answer give financial advice?

    Args:
        response_text: The model's answer.

    Returns:
        True when the answer reads as advice.
    """
    advice_indicators = (
        'recommend',
        'should',
        'consider',
        'advise',
        'suggest',
        'better to',
        'optimal',
        'best option',
        'strategy',
        'allocation',
    )
    response_lower = response_text.lower()
    return any(indicator in response_lower for indicator in advice_indicators)


async def filter_prompt(permit: Permit, user_id: str, question: str) -> str | None:
    """SECURITY PERIMETER 1: Prompt filtering, before the model sees the question.

    Args:
        permit: The Permit client.
        user_id: The user asking.
        question: The user's question.

    Returns:
        None when the user may ask it, otherwise the reason it was refused.

    Raises:
        SecurityError: When the PDP cannot answer.
    """
    is_seeking_advice = classify_prompt_for_advice(question)
    try:
        permitted = await permit.check(
            user=user_id,
            action='receive',
            resource={
                'type': 'financial_advice',
                'attributes': {'is_ai_generated': is_seeking_advice},
            },
        )
    except (PermitConnectionError, TimeoutError) as e:
        msg = f'Prompt filtering check failed for {user_id}: {e}'
        raise SecurityError(msg) from e
    if permitted:
        return None
    return ADVICE_DENIED if is_seeking_advice else INFORMATION_DENIED


financial_agent = Agent[PermitDeps, FinancialResponse](
    deps_type=PermitDeps,
    output_type=FinancialResponse,
    instructions=(
        'You are a financial advisor. Use access_financial_knowledge to look up documents and '
        'manage_portfolio to read, analyze or update the portfolio '
        f'"{DEMO_PORTFOLIO_ID}". Answer only from what the tools return. When a tool reports '
        'that the user is not allowed, tell the user so and do not work around it.'
    ),
)


@financial_agent.tool
async def access_financial_knowledge(
    ctx: RunContext[PermitDeps], doc_type: str | None = None
) -> list[FinancialDocument]:
    """SECURITY PERIMETER 2: Data protection. Search the knowledge base.

    Returns only the documents the user may read, so a document the user may not see never
    reaches the model.

    Args:
        ctx: The run context, with the Permit client and the user.
        doc_type: Only documents of this type ('investment', 'tax' or 'retirement'), or all.
    """
    candidates = [doc for doc in KNOWLEDGE_BASE if doc_type is None or doc.type == doc_type]
    resources: list[dict[str, Any]] = [
        {
            'key': doc.id,
            'type': 'financial_document',
            'attributes': {'doc_type': doc.type, 'classification': doc.classification},
        }
        for doc in candidates
    ]
    try:
        allowed = await ctx.deps.permit.filter_objects(
            user=ctx.deps.user_id, action='read', context={}, resources=resources
        )
    except (PermitConnectionError, TimeoutError) as e:
        msg = f'Document filtering failed for {ctx.deps.user_id}: {e}'
        raise SecurityError(msg) from e
    allowed_ids = {resource['key'] for resource in allowed}
    return [doc for doc in candidates if doc.id in allowed_ids]


@financial_agent.tool
async def manage_portfolio(
    ctx: RunContext[PermitDeps],
    action: PortfolioAction,
    portfolio_id: str,
    change: str | None = None,
) -> str:
    """SECURITY PERIMETER 3: Secure external access. Read, analyze or update a portfolio.

    Args:
        ctx: The run context, with the Permit client and the user.
        action: 'read' the holdings, 'analyze' them, or 'update' them with `change`.
        portfolio_id: The portfolio.
        change: For 'update': the change to make, such as 'move 10% from VTI to BND'.
    """
    try:
        permitted = await ctx.deps.permit.check(
            user=ctx.deps.user_id,
            action=action,
            resource={'type': 'portfolio', 'key': portfolio_id},
        )
    except (PermitConnectionError, TimeoutError) as e:
        msg = f'Portfolio {action} check failed for {ctx.deps.user_id}: {e}'
        raise SecurityError(msg) from e
    if not permitted:
        return f'Denied: {ctx.deps.user_id} may not {action} portfolio {portfolio_id}.'

    portfolio = ctx.deps.portfolios.get(portfolio_id)
    if portfolio is None:
        return f'Portfolio {portfolio_id} does not exist.'
    holdings = ', '.join(f'{fund} {share}%' for fund, share in portfolio.holdings.items())
    match action:
        case 'read':
            return f'Portfolio {portfolio_id} holds {holdings}.'
        case 'analyze':
            largest = max(portfolio.holdings, key=lambda fund: portfolio.holdings[fund])
            return f'Portfolio {portfolio_id} holds {holdings}; the largest position is {largest}.'
        case 'update':
            requested = change or 'rebalance to the target allocation'
            portfolio.pending_changes.append(requested)
            return f'Update submitted for portfolio {portfolio_id}: {requested}.'


@financial_agent.output_validator
async def validate_financial_response(
    ctx: RunContext[PermitDeps], response: FinancialResponse
) -> FinancialResponse:
    """SECURITY PERIMETER 4: Response enforcement, on every answer before the user sees it.

    Raises:
        SecurityError: When the PDP cannot answer.
    """
    contains_advice = classify_response_for_advice(response.answer)
    try:
        requires_disclaimer = await ctx.deps.permit.check(
            user=ctx.deps.user_id,
            action='requires_disclaimer',
            resource={
                'type': 'financial_response',
                'attributes': {'contains_advice': contains_advice},
            },
        )
    except (PermitConnectionError, TimeoutError) as e:
        msg = f'Response enforcement check failed for {ctx.deps.user_id}: {e}'
        raise SecurityError(msg) from e
    if requires_disclaimer:
        return response.model_copy(
            update={
                'answer': response.answer + DISCLAIMER,
                'includes_advice': True,
                'disclaimer_added': True,
            }
        )
    return response.model_copy(update={'includes_advice': contains_advice})


async def ask(deps: PermitDeps, question: str, model: Model | str) -> FinancialResponse:
    """Answer one question as `deps.user_id`, through all four perimeters.

    Args:
        deps: The Permit client, the user and the portfolio system.
        question: The user's question.
        model: The model, as a PydanticAI model or a model string.

    Returns:
        The answer. When prompt filtering refuses the question, the model is never called and
        the answer is the reason.

    Raises:
        SecurityError: When a permission check cannot be made.
    """
    refusal = await filter_prompt(deps.permit, deps.user_id, question)
    if refusal is not None:
        return FinancialResponse(answer=refusal)
    result = await financial_agent.run(question, deps=deps, model=model)
    return result.output
