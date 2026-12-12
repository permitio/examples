"""Browser smoke test: the flows list, the chat flow's canvas, and its Playground per demo user.

What each user may see comes from `example/policy.py`, so the same test checks the stack against
the mock PDP (CI) and against a real PDP.
"""

import pytest
from playwright.sync_api import Page, expect

from example import flows, policy

QUESTION = 'list all the recent diagnoses'
CHAT_NODES = (
    'chat_input',
    'search_embeddings',
    'search_store',
    'permit_filter',
    'context_parser',
    'prompt',
    'chat_model',
    'answer_output',
    'context_output',
)
# Langflow loads a flow in a few seconds, but a cold CI runner can take longer. A local model on a
# CPU can take a minute to answer.
LOAD_TIMEOUT_MS = 30_000
RUN_TIMEOUT_MS = 120_000


def open_flow(page: Page, spec: flows.FlowSpec) -> None:
    page.goto(f'/flow/{spec.flow_id}')
    expect(page.get_by_test_id('flow_name')).to_have_text(spec.name, timeout=LOAD_TIMEOUT_MS)


def ask_as(page: Page, user: str, question: str) -> None:
    """Set Permit Filter's user on the canvas, then ask in a new Playground chat."""
    permit_filter = page.get_by_test_id('rf__node-permit_filter')
    permit_filter.get_by_test_id('popover-anchor-input-user').fill(user)
    page.get_by_test_id('playground-btn-flow-io').click()
    page.get_by_role('button', name='New Chat').click()
    page.get_by_test_id('input-chat-playground').fill(question)
    page.get_by_test_id('button-send').click()


def test_flows_list_shows_both_flows(page: Page) -> None:
    page.goto('/')
    for spec in flows.SPECS:
        expect(page.get_by_test_id(f'flow-name-{spec.flow_id}')).to_have_text(
            spec.name, timeout=LOAD_TIMEOUT_MS
        )


def test_chat_canvas_shows_the_permit_filter_between_search_and_prompt(page: Page) -> None:
    open_flow(page, flows.CHAT)
    for node in CHAT_NODES:
        expect(page.get_by_test_id(f'rf__node-{node}')).to_be_visible()
    permit_filter = page.get_by_test_id('rf__node-permit_filter')
    for field, value in (
        ('user', flows.DEFAULT_USER),
        ('action', 'view'),
        ('resource_type', 'Diagnosis'),
        ('id_field', 'diagnosis_id'),
        ('pdp_url', flows.COMPOSE_PDP_URL),
    ):
        expect(permit_filter.get_by_test_id(f'popover-anchor-input-{field}')).to_have_value(value)


def test_ingestion_canvas_shows_the_diagnoses(page: Page) -> None:
    open_flow(page, flows.INGESTION)
    for node in ('create_records', 'ingest_embeddings', 'ingest_store'):
        expect(page.get_by_test_id(f'rf__node-{node}')).to_be_visible()


@pytest.mark.parametrize('user', [u.key for u in policy.USERS])
def test_playground_shows_only_the_diagnoses_the_user_may_view(page: Page, user: str) -> None:
    open_flow(page, flows.CHAT)
    ask_as(page, user, QUESTION)

    expect(page.get_by_test_id(f'chat-message-User-{QUESTION}')).to_have_count(1)
    replies = page.get_by_test_id('div-chat-message')
    # Two replies: the Permit Filter context, then the model's answer.
    expect(replies).to_have_count(2, timeout=RUN_TIMEOUT_MS)
    viewable = policy.viewable(policy.user(user))
    for key, text in policy.DIAGNOSIS_TEXTS.items():
        if key in viewable:
            expect(replies.filter(has_text=text).first).to_be_visible()
        else:
            for index in range(2):
                expect(replies.nth(index)).not_to_contain_text(text)
