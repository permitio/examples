#  Copyright 2022-2023 Amazon.com, Inc. or its affiliates. All Rights Reserved.
#
#  Licensed under the Apache License, Version 2.0 (the "License");
#  you may not use this file except in compliance with the License.
#  You may obtain a copy of the License at
#
#       https://www.apache.org/licenses/LICENSE-2.0
#
#  Unless required by applicable law or agreed to in writing, software
#  distributed under the License is distributed on an "AS IS" BASIS,
#  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
#  See the License for the specific language governing permissions and
#  limitations under the License.
#
#  Modified by Permit.io: talks to a TinyTodo server already running in Docker Compose (set
#  TINYTODO_URL to change where), and reports denials from the server's 403 answers.

"""The TinyTodo client. Run it with `uv run python -i tinytodo.py`, then call its commands.

Example:
    >>> set_user(andrew)
    >>> create_list("Cedar blog post")
    >>> share_list(0, interns)
"""

import functools
import os
from collections.abc import Callable
from typing import Any

import requests

SERVER_URL = os.environ.get("TINYTODO_URL", "http://localhost:8080")
TIMEOUT_SECONDS = 10

session = requests.Session()


class Entity:
    """A Cedar entity, named by its type and id."""

    type = ""

    def __init__(self, name: str) -> None:
        """Names the entity.

        Args:
            name: The entity's id, such as `andrew`.
        """
        self.name = name

    def __repr__(self) -> str:
        return self.euid()

    def __str__(self) -> str:
        return self.name

    def euid(self) -> str:
        """Returns the entity's UID in Cedar syntax, such as `User::"andrew"`."""
        return f'{self.type}::"{self.name}"'


class User(Entity):
    """A TinyTodo user."""

    type = "User"


class Team(Entity):
    """A TinyTodo team."""

    type = "Team"


class List(Entity):
    """A task list, from its id (`0`) or its UID (`List::"0"`)."""

    type = "List"

    def __init__(self, x: str | int) -> None:
        """Takes a list id or a list UID.

        Args:
            x: The list's id, such as `0`, or its UID, such as `List::"0"`.
        """
        super().__init__(parse_euid(x, self.type) if isinstance(x, str) else str(x))


def parse_euid(euid: str, expected_type: str) -> str:
    """Returns the id in a Cedar UID such as `List::"0"`.

    Args:
        euid: The UID, or a bare id such as `0`.
        expected_type: The entity type the UID must have.

    Raises:
        ValueError: The UID has another type, or is not a UID.
    """
    if "::" not in euid:
        return euid
    typ, _, quoted = euid.partition("::")
    if len(quoted) < 2 or not (quoted.startswith('"') and quoted.endswith('"')):
        raise ValueError(f"Failed to parse euid: {euid}")
    if typ != expected_type:
        raise ValueError(f"Expected type: {expected_type}, got {typ}")
    return quoted[1:-1]


# The users and teams in the server's entities.json
emina, aaron, andrew, kesha = (User(name) for name in ("emina", "aaron", "andrew", "kesha"))
admin, interns, temp = (Team(name) for name in ("admin", "interns", "temp"))

current_user: User | None = None


def set_user(user: User) -> None:
    """Sets the user the next commands run as."""
    global current_user
    current_user = user
    print(f"User is now {user}")


class NoSuchTaskError(Exception):
    """The list has no task with that number."""

    def __init__(self, lst: List, task_number: int) -> None:
        """Records which list and task number.

        Args:
            lst: The list.
            task_number: The task's number on the list, from 1.
        """
        super().__init__(f"No such task number {task_number} on list {lst}")


class RequestFailedError(Exception):
    """A request made while preparing a command failed."""

    def __init__(self, resp: requests.Response) -> None:
        """Keeps the failed response.

        Args:
            resp: The server's answer.
        """
        super().__init__(resp.text)
        self.resp = resp


Printer = Callable[[Any], str]


def web_req(
    name: str,
) -> Callable[[Callable[..., tuple[requests.Response, Printer]]], Callable[..., None]]:
    """Turns a function that sends a request into a REPL command that prints the outcome.

    The function takes the current user and the command's arguments, and returns the server's
    response and a function that formats a successful response's body.

    Args:
        name: The command's name, for the access-denied message.
    """

    def decorator(func: Callable[..., tuple[requests.Response, Printer]]) -> Callable[..., None]:
        @functools.wraps(func)
        def wrapper(*args: object, **kwargs: object) -> None:
            if current_user is None:
                print("No user set! Use `set_user()`")
                return
            try:
                resp, printer = func(current_user, *args, **kwargs)
            except RequestFailedError as e:
                resp, printer = e.resp, str
            except NoSuchTaskError as e:
                print(e)
                return
            except requests.ConnectionError:
                print(f"No TinyTodo server at {SERVER_URL}. Start it with `docker compose up`.")
                return
            shown = [*map(str, args), *(f"{k}={v}" for k, v in kwargs.items())]
            print(describe_response(name, current_user, shown, resp, printer))

        return wrapper

    return decorator


def describe_response(
    name: str, user: User, args: list[str], resp: requests.Response, printer: Printer
) -> str:
    """Returns the line the REPL prints for a command's response."""
    if resp.status_code == requests.codes.ok:
        return printer(resp.json())
    if resp.status_code == requests.codes.forbidden:
        on = ", ".join(args)
        return f"Access denied. User {user} is not authorized to {name} on [{on}]"
    try:
        error = resp.json()["error"]
    except (ValueError, KeyError, TypeError):
        error = resp.text
    return f"Error (HTTP {resp.status_code}): {error}"


def get(path: str, params: dict[str, str]) -> requests.Response:
    """Sends a GET to the server."""
    return session.get(f"{SERVER_URL}{path}", params=params, timeout=TIMEOUT_SECONDS)


def post(path: str, data: dict[str, Any]) -> requests.Response:
    """Sends a POST with a JSON body to the server."""
    return session.post(f"{SERVER_URL}{path}", json=data, timeout=TIMEOUT_SECONDS)


def delete(path: str, data: dict[str, Any]) -> requests.Response:
    """Sends a DELETE with a JSON body to the server."""
    return session.delete(f"{SERVER_URL}{path}", json=data, timeout=TIMEOUT_SECONDS)


### Commands ###


@web_req("Get Lists")
def get_lists(user: User) -> tuple[requests.Response, Printer]:
    """Prints the lists the current user may see."""

    def printer(lists: list[str]) -> str:
        if not lists:
            return f"No lists for {user}"
        return "Lists: " + ", ".join(str(List(lst)) for lst in lists)

    return get("/api/lists/get", {"uid": user.euid()}), printer


@web_req("Create List")
def create_list(user: User, name: str) -> tuple[requests.Response, Printer]:
    """Creates a list owned by the current user."""
    resp = post("/api/list/create", {"uid": user.euid(), "name": name})
    return resp, lambda euid: f"Created list ID {List(euid)}"


@web_req("Get List")
def get_list(user: User, list_id: str | int) -> tuple[requests.Response, Printer]:
    """Prints a list and its tasks."""
    lst = List(list_id)
    return get_list_response(user, lst), display_list(lst)


def get_list_response(user: User, lst: List) -> requests.Response:
    """Asks the server for a list."""
    return get("/api/list/get", {"uid": user.euid(), "list": lst.euid()})


def display_list(lst: List) -> Printer:
    """Returns a function that formats a list for the REPL."""

    def inner(obj: dict[str, Any]) -> str:
        tasks = sorted(obj["tasks"], key=lambda task: task["id"])
        lines = [
            f"=== {obj['name']} ===",
            f"List ID: {lst}",
            f"Owner: {obj['owner']}",
            "Tasks:",
        ]
        lines += [display_task(i, task) for i, task in enumerate(tasks, start=1)]
        return "\n".join(lines)

    return inner


def display_task(number: int, task: dict[str, Any]) -> str:
    """Formats one task, such as `1. [X] Draft the post`."""
    box = "[X]" if task["state"] == "Checked" else "[ ]"
    return f"{number}. {box} {task['name']}"


def find_task(user: User, lst: List, task_number: int) -> dict[str, Any]:
    """Returns a task by its number on the list, as `get_list` shows it (from 1).

    Raises:
        RequestFailedError: The user may not see the list, or it does not exist.
        NoSuchTaskError: The list has no task with that number.
    """
    resp = get_list_response(user, lst)
    if resp.status_code != requests.codes.ok:
        raise RequestFailedError(resp)
    tasks = sorted(resp.json()["tasks"], key=lambda task: task["id"])
    if 1 <= task_number <= len(tasks):
        return tasks[task_number - 1]
    raise NoSuchTaskError(lst, task_number)


@web_req("Create Task")
def create_task(user: User, list_id: str | int, name: str) -> tuple[requests.Response, Printer]:
    """Adds a task to a list."""
    lst = List(list_id)
    resp = post("/api/task/create", {"uid": user.euid(), "list": lst.euid(), "name": name})
    return resp, lambda _: f"Created task on list ID {lst}"


@web_req("Toggle Task")
def toggle_task(
    user: User, list_id: str | int, task_number: int
) -> tuple[requests.Response, Printer]:
    """Checks or unchecks a task."""
    lst = List(list_id)
    task = find_task(user, lst, task_number)
    data = {
        "uid": user.euid(),
        "list": lst.euid(),
        "task": task["id"],
        "state": toggle_state(task["state"]),
    }
    return post("/api/task/update", data), lambda _: f"Toggled task on list ID {lst}"


@web_req("Change Task Description")
def change_task_description(
    user: User, list_id: str | int, task_number: int, desc: str
) -> tuple[requests.Response, Printer]:
    """Renames a task."""
    lst = List(list_id)
    task = find_task(user, lst, task_number)
    data = {"uid": user.euid(), "list": lst.euid(), "task": task["id"], "name": desc}
    return post("/api/task/update", data), lambda _: "Description Updated"


@web_req("Delete Task")
def delete_task(
    user: User, list_id: str | int, task_number: int
) -> tuple[requests.Response, Printer]:
    """Deletes a task."""
    lst = List(list_id)
    task = find_task(user, lst, task_number)
    data = {"uid": user.euid(), "list": lst.euid(), "task": task["id"]}
    return delete("/api/task/delete", data), lambda _: "Task Deleted"


@web_req("Delete List")
def delete_list(user: User, list_id: str | int) -> tuple[requests.Response, Printer]:
    """Deletes a list."""
    data = {"uid": user.euid(), "list": List(list_id).euid()}
    return delete("/api/list/delete", data), lambda _: "List Deleted"


@web_req("Share List")
def share_list(
    user: User, list_id: str | int, share_with: User | Team, read_only: bool = True
) -> tuple[requests.Response, Printer]:
    """Shares a list with a user or a team, as a reader (the default) or an editor."""
    lst = List(list_id)
    role = "reader" if read_only else "editor"
    data = {
        "uid": user.euid(),
        "list": lst.euid(),
        "role": role.capitalize(),
        "share_with": share_with.euid(),
    }
    return post("/api/share", data), lambda _: f"Shared list ID {lst} with {share_with} as {role}"


@web_req("Unshare List")
def unshare_list(
    user: User, list_id: str | int, unshare_with: User | Team, read_only: bool = True
) -> tuple[requests.Response, Printer]:
    """Takes back a reader (the default) or editor share."""
    lst = List(list_id)
    role = "reader" if read_only else "editor"
    data = {
        "uid": user.euid(),
        "list": lst.euid(),
        "role": role.capitalize(),
        "unshare_with": unshare_with.euid(),
    }
    permission = "read" if read_only else "edit"
    return delete(
        "/api/share", data
    ), lambda _: f"Unshared {permission} permissions on list ID {lst} with {unshare_with}"


def toggle_state(state: str) -> str:
    """Returns the other task state.

    Raises:
        ValueError: The state is neither Checked nor Unchecked.
    """
    if state == "Unchecked":
        return "Checked"
    if state == "Checked":
        return "Unchecked"
    raise ValueError(f"Invalid state: {state}")
