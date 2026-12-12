"""Browser smoke test: the flows list, each flow's canvas, and each flow's Playground per test user.

Each user's expected answer comes from `pdp_decisions.json`, what the policy grants them, so the
same test checks the stack against the mock PDP (CI) and against a real PDP.
"""

from dataclasses import dataclass

import pytest
from playwright.sync_api import Page, expect

from e2e.mock_pdp import load_grants
from example.flows import BOOKING_IDS, FLIGHT_BOOKING, SPECS, FlowSpec

GRANTS = load_grants()
# The README's example message of each flow.
MESSAGES = {
    'Flight Search': 'Flights from NYC to LA',
    'Flight Information': "What's the pet travel policy?",
    'Flight Booking': 'Book a ticket for me from LAX to BOS',
}
# The nodes every flow has on its canvas (their IDs in example/flows.py).
COMMON_NODES = (
    'jwt_input',
    'chat_input',
    'jwt_validator',
    'permissions_check',
    'if_else',
    'allowed_prompt',
    'allowed_output',
    'denied_output',
)
# Langflow loads a flow and runs it in under a few seconds, but a cold CI runner can take longer.
LOAD_TIMEOUT_MS = 30_000
RUN_TIMEOUT_MS = 60_000


@dataclass(frozen=True)
class Persona:
    """A test user, and what the README calls them."""

    user: str
    label: str


PERSONAS = (
    Persona('user-001', 'premium, domestic, verified'),
    Persona('user-002', 'basic, international, unverified'),
)


def is_allowed(user: str, spec: FlowSpec) -> bool:
    """What the policy answers for the flow's Permissions Check."""
    return f'{spec.resource}:{spec.action}' in GRANTS[user]


def expected_answer(user: str, spec: FlowSpec) -> str:
    """The Playground's answer: the allowed path's prompt, or Permissions Check's denial."""
    if not is_allowed(user, spec):
        return f'Permission denied for {user} to {spec.action} on {spec.resource}'
    allowed_ids = ','.join(BOOKING_IDS) if spec is FLIGHT_BOOKING else ''
    return spec.allowed_template.format(query=MESSAGES[spec.name], allowed_ids=allowed_ids)


def open_flow(page: Page, spec: FlowSpec) -> None:
    page.goto(f'/flow/{spec.flow_id}')
    expect(page.get_by_test_id('flow_name')).to_have_text(spec.name, timeout=LOAD_TIMEOUT_MS)
    expect(page.get_by_test_id('rf__node-jwt_input')).to_be_visible(timeout=LOAD_TIMEOUT_MS)


def run_in_playground(page: Page, token: str, message: str) -> None:
    """Paste the token into the flow's Text Input, then send the message in a new Playground chat.

    A new chat, so that earlier runs' messages are not on the page.
    """
    page.get_by_test_id('rf__node-jwt_input').get_by_test_id('textarea_str_input_value').fill(token)
    page.get_by_test_id('playground-btn-flow-io').click()
    page.get_by_role('button', name='New Chat').click()
    page.get_by_test_id('input-chat-playground').fill(message)
    page.get_by_test_id('button-send').click()


def test_flows_list_shows_the_three_flows(page: Page) -> None:
    page.goto('/')
    for spec in SPECS:
        expect(page.get_by_test_id(f'flow-name-{spec.flow_id}')).to_have_text(
            spec.name, timeout=LOAD_TIMEOUT_MS
        )


def test_sidebar_lists_the_package_components(page: Page) -> None:
    """Langflow loaded the permit-langflow components from LANGFLOW_COMPONENTS_PATH.

    The flows carry their components' code, so they run without it; only the sidebar shows that
    the package's folder is on the path, for building new flows.
    """
    open_flow(page, SPECS[0])
    expect(page.get_by_test_id('disclosure-permit')).to_be_visible()
    page.get_by_test_id('sidebar-search-input').fill('permit')
    for component in ('jwt-validator', 'permissions-check', 'data-protection'):
        expect(page.get_by_test_id(f'add-component-button-{component}')).to_be_attached()


@pytest.mark.parametrize('spec', SPECS, ids=lambda spec: spec.name)
def test_canvas_shows_the_permit_components(page: Page, spec: FlowSpec) -> None:
    open_flow(page, spec)
    nodes = (*COMMON_NODES, 'data_protection') if spec is FLIGHT_BOOKING else COMMON_NODES
    for node in nodes:
        expect(page.get_by_test_id(f'rf__node-{node}')).to_be_visible()
    check = page.get_by_test_id('rf__node-permissions_check')
    expect(check.get_by_test_id('popover-anchor-input-action')).to_have_value(spec.action)
    expect(check.get_by_test_id('popover-anchor-input-resource')).to_have_value(spec.resource)
    expect(check.get_by_test_id('popover-anchor-input-pdp_url')).to_have_value('http://pdp:7000')
    expect(page.get_by_test_id('sidebar-search-input')).to_be_visible()


@pytest.mark.parametrize('persona', PERSONAS, ids=lambda persona: persona.user)
@pytest.mark.parametrize('spec', SPECS, ids=lambda spec: spec.name)
def test_playground_answers_as_the_policy_says(
    page: Page, tokens: dict[str, str], spec: FlowSpec, persona: Persona
) -> None:
    open_flow(page, spec)
    run_in_playground(page, tokens[persona.user], MESSAGES[spec.name])

    expect(page.get_by_test_id(f'chat-message-User-{MESSAGES[spec.name]}')).to_have_count(1)
    answer = page.get_by_test_id('div-chat-message')
    expected = expected_answer(persona.user, spec).splitlines()
    expect(answer).to_contain_text(expected[0], timeout=RUN_TIMEOUT_MS)
    expect(answer).to_have_count(1)
    for line in expected[1:]:
        expect(answer).to_contain_text(line)
    other_path = 'Permission denied' if is_allowed(persona.user, spec) else 'Permission granted'
    expect(answer).not_to_contain_text(other_path)
    if not is_allowed(persona.user, spec):
        expect(answer).not_to_contain_text(MESSAGES[spec.name])


def test_invalid_token_stops_the_flow_at_jwt_validator(page: Page) -> None:
    spec = SPECS[0]
    open_flow(page, spec)
    run_in_playground(page, 'not-a-jwt', MESSAGES[spec.name])

    build_error = page.get_by_label('Flow build failed')
    expect(build_error).to_contain_text(
        'JWT validation failed: Not enough segments', timeout=RUN_TIMEOUT_MS
    )
    expect(page.get_by_test_id('div-chat-message')).to_have_count(0)
