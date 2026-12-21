import itertools
import re

import pytest

from permit_fastmcp.middleware.utils import generate_action_from_tool_name


@pytest.mark.parametrize(
    ("tool_name", "action"),
    [
        ("greet-jwt", "greet-jwt"),
        ("my_tool", "my_tool"),
        ("get_xml", "get_xml"),
        ("my.tool", "my_x2E_tool"),
        ("path/to", "path_x2F_to"),
        ("my_x2E_tool", "my_x5F_x2E_tool"),
    ],
)
def test_action_for_a_tool_name(tool_name, action):
    assert generate_action_from_tool_name(tool_name) == action


def test_different_tools_never_share_an_action():
    names = {
        "".join(letters)
        for length in range(1, 7)
        for letters in itertools.product("_x2E.-", repeat=length)
    }
    actions = {generate_action_from_tool_name(name) for name in names}
    assert len(actions) == len(names)
    assert all(re.fullmatch(r"[A-Za-z0-9_-]+", action) for action in actions)
