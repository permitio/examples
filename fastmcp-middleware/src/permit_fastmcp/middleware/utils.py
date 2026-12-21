import re

# What a Permit key can't hold, and an underscore that could be read as the start of an escape.
_ESCAPED = re.compile(r"[^A-Za-z0-9_-]|_(?=x[0-9A-F]+[^A-Za-z0-9-])")


def generate_action_from_tool_name(tool_name: str) -> str:
    """Turn a tool name into a Permit action key.

    Permit keys hold letters, digits, ``_`` and ``-``. A name made of those is its own key. Any
    other character becomes ``_x<hex code>_``, so two different tools never share a key.

    Args:
        tool_name: The tool's name, as the server lists it.

    Returns:
        The action key: ``my_tool`` for ``my_tool``, ``my_x2E_tool`` for ``my.tool``.
    """
    return _ESCAPED.sub(lambda match: f"_x{ord(match[0]):02X}_", tool_name)
