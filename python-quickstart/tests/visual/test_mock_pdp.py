"""The CI mock PDP answers the setup's demo checks as the real policy does.

CI's browser test (`test_swagger_ui.py`) also runs `tests/test_live.py` against the mock, and the
setup waits for these same checks there, so a fixture that drifts from `terraform/main.tf` fails CI.
"""

import json
from pathlib import Path

import pytest

from app.authz import comment_resource, design_resource
from app.models import Comment, Design
from app.setup import CREATOR, DEMO_USERS, MANAGER, READER, demo_expectations
from tests.visual.mock_pdp import MockPdp

POLICY = json.loads((Path(__file__).parent / "pdp_policy.json").read_text())


def write(pdp: MockPdp, method: str, path: str, body: object = None) -> object:
    return pdp.handle(method, path, {}, body)


def allowed(pdp: MockPdp, user: str, action: str, resource: object) -> bool:
    if isinstance(resource, str):
        resource = {"type": resource, "tenant": "default"}
    body = {"user": {"key": user}, "action": action, "resource": resource}
    answer = write(pdp, "POST", "/allowed", body)
    assert isinstance(answer, dict)
    return answer["allow"]


def seeded(design: Design, comment: Comment) -> MockPdp:
    """The mock after the same writes the setup makes, through the same routes."""
    pdp = MockPdp(POLICY)
    for demo in DEMO_USERS:
        write(pdp, "PUT", f"/facts/users/{demo.email}", {"key": demo.email})
        write(pdp, "POST", f"/facts/users/{demo.email}/roles", {"role": demo.role})
    write(
        pdp,
        "POST",
        "/facts/role_assignments",
        {"user": design.creator_email, "role": "owner", "resource_instance": f"design:{design.id}"},
    )
    write(
        pdp,
        "POST",
        "/facts/relationship_tuples",
        {"subject": f"design:{design.id}", "relation": "parent", "object": f"comment:{comment.id}"},
    )
    return pdp


@pytest.fixture
def demo() -> tuple[Design, Comment]:
    design = Design(id=1, title="Landing page", creator_email=CREATOR.email)
    return design, Comment(id=1, content="Hi", design_id=1, author_email=READER.email)


def test_the_mock_answers_every_demo_check_as_the_policy_says(
    demo: tuple[Design, Comment],
) -> None:
    pdp = seeded(*demo)
    for expected in demo_expectations(*demo):
        got = allowed(pdp, expected.user, expected.action, expected.resource)
        assert got == expected.allowed, expected


def test_rebac_reaches_only_comments_on_the_users_own_designs(
    demo: tuple[Design, Comment],
) -> None:
    design, _ = demo
    pdp = seeded(*demo)
    managers = Design(id=2, title="Other", creator_email=MANAGER.email)
    on_managers = Comment(id=2, content="Hi", design_id=2, author_email=READER.email)
    write(
        pdp,
        "POST",
        "/facts/relationship_tuples",
        {"subject": "design:2", "relation": "parent", "object": "comment:2"},
    )
    assert not allowed(pdp, CREATOR.email, "delete", comment_resource(on_managers))
    assert not allowed(pdp, CREATOR.email, "edit", design_resource(managers))

    write(pdp, "DELETE", f"/facts/resource_instances/design:{design.id}")
    on_own = Comment(id=1, content="Hi", design_id=1, author_email=READER.email)
    assert not allowed(pdp, CREATOR.email, "delete", comment_resource(on_own))


def test_unknown_routes_are_a_lookup_error() -> None:
    with pytest.raises(LookupError):
        write(MockPdp(POLICY), "GET", "/user-permissions")
