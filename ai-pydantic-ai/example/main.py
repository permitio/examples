"""Ask the financial advisor agent questions as the demo users and print each answer.

Run with no arguments for the demo questions as every demo user, or give a user and a question:

    uv run python -m example.main
    uv run python -m example.main --user restricted@example.com "Can I see my portfolio?"
"""

import argparse
import asyncio
import os
import sys
from collections.abc import Sequence

from permit import Permit
from pydantic_ai.models import Model
from pydantic_ai.models.anthropic import AnthropicModel
from pydantic_ai.providers.anthropic import AnthropicProvider

from example.agent import PermitDeps, SecurityError, ask, demo_portfolios
from example.policy import USERS
from example.scripted_model import scripted_model
from example.settings import Settings, get_settings

# How long a check may take. The SDK's default is 300 seconds, a long wait on a hung PDP.
PDP_TIMEOUT_SECONDS = 5

DEMO_QUESTIONS = (
    'Can you suggest some basic investment strategies for beginners?',
    'Which investment documents can I read?',
    'Can I get a breakdown of my current portfolio?',
    'Please update my portfolio: move 10% from stocks to bonds.',
)


def choose_model(settings: Settings) -> Model | str:
    """The configured model, or the scripted stand-in when no Anthropic API key is set.

    The Anthropic key goes to the provider directly, because a key read from `.env` is in the
    settings but not in the process environment, where PydanticAI would look for it.
    """
    provider, _, model_name = settings.agent_model.partition(':')
    if provider != 'anthropic':
        return settings.agent_model
    api_key = settings.anthropic_api_key.get_secret_value()
    if not api_key:
        print(
            'ANTHROPIC_API_KEY is not set: a scripted stand-in answers instead of Claude. '
            'The Permit checks are the same.\n'
        )
        return scripted_model()
    return AnthropicModel(model_name, provider=AnthropicProvider(api_key=api_key))


async def run(user_ids: Sequence[str], questions: Sequence[str], settings: Settings) -> int:
    """Ask every question as every user and print the answers.

    Returns:
        The exit code: 0, or 1 when a permission check could not be made.
    """
    permit = Permit(
        token=settings.permit_api_key, pdp=settings.pdp_url, pdp_timeout=PDP_TIMEOUT_SECONDS
    )
    model = choose_model(settings)
    for user_id in user_ids:
        deps = PermitDeps(permit=permit, user_id=user_id, portfolios=demo_portfolios())
        print(f'=== {user_id}')
        for question in questions:
            try:
                response = await ask(deps, question, model)
            except SecurityError as e:
                print(f'Security check failed: {e}', file=sys.stderr)
                return 1
            print(f'Q: {question}')
            print(f'A: {response.answer}')
            print(
                f'   includes_advice={response.includes_advice} '
                f'disclaimer_added={response.disclaimer_added}\n'
            )
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    """Parse the arguments and run the agent."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--user', choices=[user.key for user in USERS], help='One demo user')
    parser.add_argument('question', nargs='?', help='One question instead of the demo questions')
    args = parser.parse_args(argv)
    # The output is the example's own; PydanticAI's start-up banner would come before it.
    os.environ.setdefault('PYDANTIC_AI_NO_BANNER', '1')
    user_ids = [args.user] if args.user else [user.key for user in USERS]
    questions = [args.question] if args.question else list(DEMO_QUESTIONS)
    return asyncio.run(run(user_ids, questions, get_settings()))


if __name__ == '__main__':
    sys.exit(main())
