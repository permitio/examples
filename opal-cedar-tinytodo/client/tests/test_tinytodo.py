import json
from typing import Any

import pytest
import requests

import tinytodo


def response(status: int, body: object) -> requests.Response:
    resp = requests.Response()
    resp.status_code = status
    resp._content = json.dumps(body).encode()
    return resp


class FakeSession:
    """Answers each request from a queue, and records what was sent."""

    def __init__(self, *answers: requests.Response | Exception) -> None:
        self.answers = list(answers)
        self.sent: list[tuple[str, str, dict[str, Any]]] = []

    def _answer(self, method: str, url: str, **kwargs: Any) -> requests.Response:
        self.sent.append((method, url, kwargs.get("json") or kwargs.get("params") or {}))
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    def get(self, url: str, **kwargs: Any) -> requests.Response:
        return self._answer("GET", url, **kwargs)

    def post(self, url: str, **kwargs: Any) -> requests.Response:
        return self._answer("POST", url, **kwargs)

    def delete(self, url: str, **kwargs: Any) -> requests.Response:
        return self._answer("DELETE", url, **kwargs)


@pytest.fixture
def session(monkeypatch: pytest.MonkeyPatch) -> FakeSession:
    fake = FakeSession()
    monkeypatch.setattr(tinytodo, "session", fake)
    monkeypatch.setattr(tinytodo, "current_user", tinytodo.andrew)
    return fake


LIST_BODY = {
    "uid": 'List::"0"',
    "owner": 'User::"andrew"',
    "name": "Cedar blog post",
    "tasks": [
        {"id": 3, "name": "Revise and polish", "state": "Unchecked"},
        {"id": 1, "name": "Draft the post", "state": "Checked"},
    ],
    "readers": 'Team::"1"',
    "editors": 'Team::"2"',
}


def test_parse_euid_takes_a_uid_or_a_bare_id():
    assert tinytodo.parse_euid('List::"7"', "List") == "7"
    assert tinytodo.parse_euid("7", "List") == "7"


@pytest.mark.parametrize(
    ("euid", "message"),
    [
        ('Team::"7"', "Expected type: List, got Team"),
        ("List::7", "Failed to parse euid: List::7"),
        ('List::"', "Failed to parse euid"),
    ],
)
def test_parse_euid_rejects_other_types_and_malformed_uids(euid: str, message: str):
    with pytest.raises(ValueError, match=message):
        tinytodo.parse_euid(euid, "List")


def test_entities_render_as_cedar_uids():
    assert tinytodo.andrew.euid() == 'User::"andrew"'
    assert tinytodo.admin.euid() == 'Team::"admin"'
    assert tinytodo.List(0).euid() == 'List::"0"'
    assert repr(tinytodo.interns) == 'Team::"interns"'


def test_commands_need_a_user(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]):
    monkeypatch.setattr(tinytodo, "current_user", None)
    tinytodo.get_lists()
    assert capsys.readouterr().out == "No user set! Use `set_user()`\n"


def test_create_list_sends_the_user_and_prints_the_id(session: FakeSession, capsys):
    session.answers.append(response(200, 'List::"0"'))
    tinytodo.create_list("Cedar blog post")
    assert session.sent == [
        (
            "POST",
            "http://localhost:8080/api/list/create",
            {"uid": 'User::"andrew"', "name": "Cedar blog post"},
        )
    ]
    assert capsys.readouterr().out == "Created list ID 0\n"


def test_get_list_prints_the_tasks_in_id_order(session: FakeSession, capsys):
    session.answers.append(response(200, LIST_BODY))
    tinytodo.get_list(0)
    assert capsys.readouterr().out == (
        "=== Cedar blog post ===\n"
        "List ID: 0\n"
        'Owner: User::"andrew"\n'
        "Tasks:\n"
        "1. [X] Draft the post\n"
        "2. [ ] Revise and polish\n"
    )


def test_get_lists_with_none_and_with_some(session: FakeSession, capsys):
    session.answers += [response(200, []), response(200, ['List::"0"', 'List::"4"'])]
    tinytodo.get_lists()
    tinytodo.get_lists()
    assert capsys.readouterr().out == "No lists for andrew\nLists: 0, 4\n"


def test_toggle_task_finds_the_task_by_its_number(session: FakeSession, capsys):
    session.answers += [response(200, LIST_BODY), response(200, {"message": "ok"})]
    tinytodo.toggle_task(0, 2)
    assert session.sent[1][2] == {
        "uid": 'User::"andrew"',
        "list": 'List::"0"',
        "task": 3,
        "state": "Checked",
    }
    assert capsys.readouterr().out == "Toggled task on list ID 0\n"


def test_a_task_number_past_the_end_is_reported(session: FakeSession, capsys):
    session.answers.append(response(200, LIST_BODY))
    tinytodo.toggle_task(0, 3)
    assert capsys.readouterr().out == "No such task number 3 on list 0\n"
    assert len(session.sent) == 1


def test_a_403_prints_access_denied(session: FakeSession, capsys):
    session.answers.append(response(403, {"error": "Authorization Denied"}))
    tinytodo.share_list(0, tinytodo.kesha, read_only=False)
    out = capsys.readouterr().out
    denied = "Access denied. User andrew is not authorized to Share List"
    assert out == f"{denied} on [0, kesha, read_only=False]\n"


def test_a_denied_lookup_before_a_change_prints_access_denied(session: FakeSession, capsys):
    session.answers.append(response(403, {"error": "Authorization Denied"}))
    tinytodo.toggle_task(0, 1)
    assert capsys.readouterr().out == (
        "Access denied. User andrew is not authorized to Toggle Task on [0, 1]\n"
    )


@pytest.mark.parametrize(
    ("answer", "expected"),
    [
        (response(404, {"error": 'No Such Entity: List::"9"'}), 'No Such Entity: List::"9"'),
        (response(503, {"error": "Authorization unavailable: ..."}), "Authorization unavailable"),
    ],
)
def test_other_errors_print_the_status_and_the_message(
    session: FakeSession, capsys, answer, expected
):
    session.answers.append(answer)
    tinytodo.delete_list(9)
    out = capsys.readouterr().out
    assert out.startswith(f"Error (HTTP {answer.status_code}): ")
    assert expected in out


def test_an_error_body_that_is_not_json_is_printed_as_is(session: FakeSession, capsys):
    resp = requests.Response()
    resp.status_code = 400
    resp._content = b"Request body deserialize error"
    session.answers.append(resp)
    tinytodo.create_list("x")
    assert capsys.readouterr().out == "Error (HTTP 400): Request body deserialize error\n"


def test_no_server_is_reported(session: FakeSession, capsys):
    session.answers.append(requests.ConnectionError("refused"))
    tinytodo.get_lists()
    out = capsys.readouterr().out
    assert (
        out == "No TinyTodo server at http://localhost:8080. Start it with `docker compose up`.\n"
    )


def test_share_and_unshare_send_the_role(session: FakeSession, capsys):
    session.answers += [response(200, {"message": "ok"}), response(200, {"message": "ok"})]
    tinytodo.share_list(0, tinytodo.interns)
    tinytodo.unshare_list(0, tinytodo.kesha, read_only=False)
    assert session.sent[0][0:2] == ("POST", "http://localhost:8080/api/share")
    assert session.sent[0][2]["role"] == "Reader"
    assert session.sent[0][2]["share_with"] == 'Team::"interns"'
    assert session.sent[1][0:2] == ("DELETE", "http://localhost:8080/api/share")
    assert session.sent[1][2]["role"] == "Editor"
    assert session.sent[1][2]["unshare_with"] == 'User::"kesha"'
    assert capsys.readouterr().out == (
        "Shared list ID 0 with interns as reader\n"
        "Unshared edit permissions on list ID 0 with kesha\n"
    )


def test_toggle_state():
    assert tinytodo.toggle_state("Checked") == "Unchecked"
    assert tinytodo.toggle_state("Unchecked") == "Checked"
    with pytest.raises(ValueError, match="Invalid state: done"):
        tinytodo.toggle_state("done")
