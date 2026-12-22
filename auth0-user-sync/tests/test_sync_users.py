"""Runs the whole command, with the real Auth0 and Permit SDKs, against the fakes."""

import pytest

from tests.conftest import RunScript
from tests.fakes import AUTH0_TOKEN, PERMIT_TOKEN, FakeAuth0, FakePermit, auth0_role, stored

HEADER = "email,user_id,given_name,family_name,provider\n"
ADA = "auth0|ada"
GRACE = "auth0|grace"
# As Auth0 writes them: a single quote before each value.
ADA_ROW = """"'ada@example.com","'auth0|ada","'Ada","'Lovelace","'db"\n"""
GRACE_ROW = """"'grace@example.com","'auth0|grace","'Grace","'Hopper","'db"\n"""

ADMIN = auth0_role("admin", "Runs the place")
EDITOR = auth0_role("editor")


@pytest.fixture(autouse=True)
def tenant(auth0: FakeAuth0) -> None:
    auth0.roles = [ADMIN, EDITOR]
    auth0.user_roles = {ADA: [ADMIN, EDITOR], GRACE: [EDITOR]}


def test_one_run_creates_the_roles_and_syncs_the_users(run: RunScript, permit: FakePermit) -> None:
    result = run(HEADER + ADA_ROW + GRACE_ROW, answer="y\n")

    assert result.exit_code == 0, result.output
    assert set(permit.roles) == {"admin", "editor"}
    assert permit.roles["admin"]["description"] == "Runs the place"
    assert set(permit.users) == {ADA, GRACE}
    ada = permit.users[ADA]
    assert (ada["email"], ada["first_name"], ada["last_name"]) == (
        "ada@example.com",
        "Ada",
        "Lovelace",
    )
    assert permit.assignments == {
        (ADA, "admin", "default"),
        (ADA, "editor", "default"),
        (GRACE, "editor", "default"),
    }
    assert "Roles created: 2. Users synced: 2, failed: 0." in result.output


def test_assigns_the_roles_in_the_chosen_tenant(run: RunScript, permit: FakePermit) -> None:
    permit.tenants.add("acme")

    result = run(HEADER + GRACE_ROW, "--yes", "--tenant_key", "acme")

    assert result.exit_code == 0, result.output
    assert permit.assignments == {(GRACE, "editor", "acme")}


def test_a_second_run_changes_nothing(run: RunScript, permit: FakePermit) -> None:
    run(HEADER + ADA_ROW + GRACE_ROW, "--yes")
    before = (dict(permit.roles), dict(permit.users), set(permit.assignments))

    result = run(HEADER + ADA_ROW + GRACE_ROW)

    assert result.exit_code == 0, result.output
    assert "Create them?" not in result.output
    assert "Roles created: 0. Users synced: 2, failed: 0." in result.output
    assert (permit.roles, permit.users, permit.assignments) == before


def test_yes_creates_the_roles_without_asking(run: RunScript, permit: FakePermit) -> None:
    result = run(HEADER, "--yes")

    assert result.exit_code == 0, result.output
    assert "Create them?" not in result.output
    assert set(permit.roles) == {"admin", "editor"}


@pytest.mark.parametrize("answer", ["n\n", ""], ids=["no", "no input"])
def test_nothing_is_written_when_the_roles_are_refused(
    run: RunScript, permit: FakePermit, answer: str
) -> None:
    result = run(HEADER + ADA_ROW, answer=answer)

    assert result.exit_code == 1
    assert "admin (key: admin)" in result.output
    assert permit.writes == []


def test_only_missing_roles_are_created(run: RunScript, permit: FakePermit) -> None:
    permit.roles["admin"] = {"key": "admin", "name": "Kept as it is"} | stored({})

    result = run(HEADER + ADA_ROW, "--yes")

    assert "Roles created: 1." in result.output
    assert permit.roles["admin"]["name"] == "Kept as it is"


def test_reads_every_page_of_roles(run: RunScript, auth0: FakeAuth0, permit: FakePermit) -> None:
    roles = [auth0_role(f"role-{number}") for number in range(230)]
    auth0.roles = roles
    auth0.user_roles = {ADA: roles[:101]}

    first = run(HEADER + ADA_ROW, "--yes")
    second = run(HEADER + ADA_ROW)

    assert first.exit_code == 0, first.output
    assert len(permit.roles) == 230
    assert len(permit.assignments) == 101
    # The second run finds all 230 only if it reads every page of Permit's roles too.
    assert "Roles created: 0." in second.output


def test_reads_every_page_when_auth0_sends_smaller_pages(
    run: RunScript, auth0: FakeAuth0, permit: FakePermit
) -> None:
    auth0.max_per_page = 1

    run(HEADER + ADA_ROW, "--yes")

    assert permit.assignments == {(ADA, "admin", "default"), (ADA, "editor", "default")}


def test_asks_auth0_once_for_a_user_with_few_roles(run: RunScript, auth0: FakeAuth0) -> None:
    run(HEADER + ADA_ROW, "--yes")

    assert auth0.requests == ["/api/v2/roles?page=0", f"/api/v2/users/{ADA}/roles?page=0"]


def test_waits_for_the_reset_after_a_rate_limit(
    run: RunScript, auth0: FakeAuth0, permit: FakePermit, sleeps: list[float]
) -> None:
    auth0.rate_limited = {"/api/v2/roles": 1, f"/api/v2/users/{ADA}/roles": 3}

    result = run(HEADER + ADA_ROW, "--yes")

    assert result.exit_code == 0, result.output
    assert len(sleeps) == 4
    assert all(0 < wait < 3 for wait in sleeps)
    assert len(permit.assignments) == 2


@pytest.mark.usefixtures("sleeps")
def test_a_user_that_stays_rate_limited_fails(
    run: RunScript, auth0: FakeAuth0, permit: FakePermit
) -> None:
    auth0.rate_limited = {f"/api/v2/users/{ADA}/roles": 100}

    result = run(HEADER + ADA_ROW + GRACE_ROW, "--yes")

    assert result.exit_code == 1
    assert "auth0|ada: FAILED, Auth0 answered 429: Global limit reached" in result.output
    assert set(permit.users) == {GRACE}


def test_a_failed_connection_fails_only_that_user(
    run: RunScript, auth0: FakeAuth0, permit: FakePermit, sleeps: list[float]
) -> None:
    auth0.unreachable = {f"/api/v2/users/{ADA}/roles"}

    result = run(HEADER + ADA_ROW + GRACE_ROW, "--yes")

    assert result.exit_code == 1
    assert "auth0|ada: FAILED, Auth0 did not answer (ConnectError" in result.output
    assert len(sleeps) == 5
    assert set(permit.users) == {GRACE}


def test_role_names_become_valid_keys(run: RunScript, auth0: FakeAuth0, permit: FakePermit) -> None:
    symbols = auth0_role("管理者")
    auth0.roles = [auth0_role("Sales Team (EU)"), auth0_role("read:reports"), symbols]
    auth0.user_roles = {ADA: auth0.roles}

    result = run(HEADER + ADA_ROW, "--yes")

    assert result.exit_code == 0, result.output
    names = {key: role["name"] for key, role in permit.roles.items()}
    assert names == {
        "Sales-Team-EU": "Sales Team (EU)",
        "read-reports": "read:reports",
        symbols["id"]: "管理者",
    }
    assert {role for _, role, _ in permit.assignments} == set(names)


def test_stops_when_two_roles_would_share_a_key(
    run: RunScript, auth0: FakeAuth0, permit: FakePermit
) -> None:
    auth0.roles = [auth0_role("Sales Team"), auth0_role("Sales-Team")]

    result = run(HEADER + ADA_ROW, "--yes")

    assert result.exit_code == 1
    assert "'Sales Team' and 'Sales-Team' would both get the Permit key" in result.output
    assert permit.writes == []


def test_empty_names_and_email_are_left_out(
    run: RunScript, auth0: FakeAuth0, permit: FakePermit
) -> None:
    auth0.user_roles["sms|1"] = []

    result = run(HEADER + ""","'sms|1",,,"'sms"\n""", "--yes")

    assert result.exit_code == 0, result.output
    assert not {"email", "first_name", "last_name"} & set(permit.users["sms|1"])


@pytest.mark.parametrize(
    ("row", "last_name"),
    [
        ("""t@example.com,auth0|ada,Gerard,'t Hooft\n""", "'t Hooft"),
        (""""'t@example.com","'auth0|ada","'Gerard","''t Hooft"\n""", "'t Hooft"),
    ],
    ids=["plain CSV", "Auth0 export"],
)
def test_a_quote_that_belongs_to_a_name_is_kept(
    run: RunScript, permit: FakePermit, row: str, last_name: str
) -> None:
    run("email,user_id,given_name,family_name\n" + row, "--yes")

    assert permit.users[ADA]["last_name"] == last_name


def test_spaces_around_a_value_are_dropped(run: RunScript, permit: FakePermit) -> None:
    result = run(HEADER + "ada@example.com , auth0|ada , Ada , ,db\n", "--yes")

    assert result.exit_code == 0, result.output
    assert set(permit.users) == {ADA}
    assert permit.users[ADA]["first_name"] == "Ada"
    assert "last_name" not in permit.users[ADA]


def test_accepts_a_byte_order_mark(run: RunScript, permit: FakePermit) -> None:
    result = run("\ufeff" + HEADER + ADA_ROW, "--yes")

    assert result.exit_code == 0, result.output
    assert set(permit.users) == {ADA}


def test_missing_columns_stop_before_any_request(
    run: RunScript, auth0: FakeAuth0, permit: FakePermit
) -> None:
    result = run("email,Id\nada@example.com,auth0|ada\n", "--yes")

    assert result.exit_code == 1
    assert "has no column user_id, given_name, family_name" in result.output
    assert auth0.requests == []
    assert permit.writes == []


def test_an_empty_file_is_reported(run: RunScript) -> None:
    result = run("", "--yes")

    assert result.exit_code == 1
    assert "has no column user_id" in result.output


def test_a_user_that_fails_does_not_stop_the_others(run: RunScript, permit: FakePermit) -> None:
    permit.failing_users = {ADA}
    rows = [
        ADA_ROW,
        """"'gone@example.com","'auth0|gone","'Gone","'User","'db"\n""",
        """"'not-an-email","'auth0|bad","'Bad","'Email","'db"\n""",
        """"'x@example.com","'samlp|idp|a b","'Bad","'Key","'saml"\n""",
        """"'no-id@example.com",,"'No","'Id","'db"\n""",
        GRACE_ROW,
    ]

    result = run(HEADER + "".join(rows), "--yes")

    assert result.exit_code == 1
    assert set(permit.users) == {GRACE}
    assert "[1/6] auth0|ada: FAILED, Permit: 500" in result.output
    assert "auth0|gone: FAILED, Auth0 answered 404: The user does not exist." in result.output
    assert "auth0|bad: FAILED, email: value is not a valid email address" in result.output
    assert "samlp|idp|a b: FAILED, key: String should match pattern" in result.output
    assert "(no user_id): FAILED" in result.output
    assert "Users synced: 1, failed: 5." in result.output
    # A failed user is named by user_id only: no other field of the record is printed.
    assert "not-an-email" not in result.output


def test_a_rerun_picks_up_the_users_that_failed(run: RunScript, permit: FakePermit) -> None:
    permit.failing_users = {ADA}
    run(HEADER + ADA_ROW + GRACE_ROW, "--yes")
    permit.failing_users = set()

    result = run(HEADER + ADA_ROW + GRACE_ROW)

    assert result.exit_code == 0, result.output
    assert len(permit.assignments) == 3


def test_stops_when_the_auth0_token_expires_midway(
    run: RunScript, auth0: FakeAuth0, permit: FakePermit
) -> None:
    auth0.expired_after = 2

    result = run(HEADER + ADA_ROW + GRACE_ROW + GRACE_ROW, "--yes")

    assert result.exit_code == 1
    assert "Stopped. Auth0 answered 401: Expired token received" in result.output
    assert set(permit.users) == {ADA}
    assert len(auth0.requests) == 3


def test_stops_on_a_wrong_permit_key(run: RunScript, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PERMIT_SDK_TOKEN", "wrong")

    result = run(HEADER + ADA_ROW, "--yes")

    assert result.exit_code == 1
    assert "Stopped. Permit: 401" in result.output


def test_stops_when_the_tenant_does_not_exist(run: RunScript, permit: FakePermit) -> None:
    permit.tenants = {"acme"}

    result = run(HEADER + ADA_ROW, "--yes")

    assert result.exit_code == 1
    assert "The Permit tenant 'default' does not exist" in result.output
    assert permit.writes == []


def test_names_the_missing_settings(run: RunScript, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("AUTH0_DOMAIN")
    monkeypatch.setenv("PERMIT_SDK_TOKEN", "")

    result = run(HEADER + ADA_ROW)

    assert result.exit_code == 1
    assert "Set PERMIT_SDK_TOKEN, AUTH0_DOMAIN in .env" in result.output


def test_takes_a_domain_pasted_as_a_url(run: RunScript, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("AUTH0_DOMAIN", "https://tenant.example.auth0.com/")

    result = run(HEADER + ADA_ROW, "--yes")

    assert result.exit_code == 0, result.output


def test_never_prints_the_tokens(run: RunScript, auth0: FakeAuth0, permit: FakePermit) -> None:
    permit.failing_users = {ADA}
    auth0.expired_after = 2

    result = run(HEADER + ADA_ROW + GRACE_ROW, "--yes")

    assert result.exit_code == 1
    assert AUTH0_TOKEN not in result.output
    assert PERMIT_TOKEN not in result.output
