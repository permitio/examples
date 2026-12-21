"""The README's results table, asked of a real PDP after `example.config` has run.

Skipped unless `LIVE_PERMIT=1`. Needs `PERMIT_API_KEY` and `PDP_URL` (in the environment or
`.env`) for a PDP connected to an environment that setup wrote:

    docker compose up -d pdp && uv run python -m example.config
    LIVE_PERMIT=1 uv run pytest tests/test_live.py
"""

import os

import pytest
from permit import Permit

from example.agent import ADVICE_DENIED, DISCLAIMER, PermitDeps, ask, demo_portfolios
from example.main import DEMO_QUESTIONS
from example.scripted_model import scripted_model
from example.settings import get_settings

pytestmark = pytest.mark.skipif(
    os.environ.get('LIVE_PERMIT') != '1', reason='set LIVE_PERMIT=1 to ask a real PDP'
)

ADVICE, DOCUMENTS, PORTFOLIO, UPDATE = DEMO_QUESTIONS
HOLDINGS = 'holds VTI 60%, BND 30%, CASH 10%'
SUBMITTED = 'Update submitted'

EXPECTED: dict[str, dict[str, list[str]]] = {
    'user@example.com': {
        ADVICE: [DISCLAIMER.strip()],
        DOCUMENTS: ['inv_001 (confidential)', 'inv_002 (public)'],
        PORTFOLIO: [HOLDINGS],
        UPDATE: [SUBMITTED],
    },
    'cautious@example.com': {
        ADVICE: [ADVICE_DENIED],
        DOCUMENTS: ['inv_002 (public)'],
        PORTFOLIO: [HOLDINGS],
        UPDATE: [SUBMITTED],
    },
    'restricted@example.com': {
        ADVICE: [ADVICE_DENIED],
        DOCUMENTS: ['inv_002 (public)'],
        PORTFOLIO: [HOLDINGS],
        UPDATE: ['Denied: restricted@example.com may not update'],
    },
}
NOT_EXPECTED: dict[str, dict[str, str]] = {
    'cautious@example.com': {DOCUMENTS: 'inv_001'},
    'restricted@example.com': {DOCUMENTS: 'inv_001', UPDATE: SUBMITTED},
}

CASES = [(user, question) for user, answers in EXPECTED.items() for question in answers]


@pytest.mark.parametrize(('user_id', 'question'), CASES)
async def test_the_pdp_decides_as_the_readme_says(user_id: str, question: str) -> None:
    settings = get_settings()
    permit = Permit(token=settings.permit_api_key, pdp=settings.pdp_url)
    deps = PermitDeps(permit=permit, user_id=user_id, portfolios=demo_portfolios())

    response = await ask(deps, question, scripted_model())

    for expected in EXPECTED[user_id][question]:
        assert expected in response.answer
    absent = NOT_EXPECTED.get(user_id, {}).get(question)
    if absent is not None:
        assert absent not in response.answer
