import secrets

import pytest
from mcp_types import PromptReference, ResourceTemplateReference

from harness.policy.support import (
    COMPLETE,
    DENIED,
    LIST_PROMPTS,
    LIST_RESOURCES,
    LIST_TOOLS,
    READ_PROMPTS,
    READ_RESOURCES,
    call,
    eventually,
    may_call,
    refusal,
    serve,
)

LISTS = ("list_tools", "list_resources", "list_resource_templates", "list_prompts")


@pytest.mark.parametrize("mode", ["auto", "legacy"])
async def test_a_role_allows_only_its_own_tools(policy, mode):
    user = await policy.user("reader", LIST_TOOLS, call("read_file"))
    async with serve(policy, user) as server, server.client(user, mode) as client:
        result = await client.call_tool("read_file")
        assert result.data == "read_file ran"
        assert await refusal(client.call_tool("delete_file")) == DENIED
        assert server.ran == ["read_file"]


async def test_a_user_permit_does_not_know_is_refused_everything(policy):
    # The known user proves that the policy reached the PDP and the server works.
    known = await policy.user("known", LIST_TOOLS, call("read_file"))
    stranger = f"stranger-{secrets.token_hex(4)}"
    async with serve(policy, known, stranger) as server:
        async with server.client(known) as client:
            assert await refusal(client.call_tool("read_file")) is None
        async with server.client(stranger) as client:
            assert await refusal(client.call_tool("read_file")) == DENIED
            assert await refusal(client.read_resource("data://report")) == DENIED
            assert await refusal(client.get_prompt("summarize")) == DENIED
            for method in LISTS:
                assert await refusal(getattr(client, method)()) == DENIED, method
        assert server.ran == ["read_file"]


async def test_reading_a_resource_needs_the_read_action(policy):
    reader = await policy.user("reader", READ_RESOURCES)
    lister = await policy.user("lister", LIST_RESOURCES)
    async with serve(policy, reader, lister) as server:
        async with server.client(reader) as client:
            assert (await client.read_resource("data://report"))[0].text == "the report"
            assert (await client.read_resource("data://reports/2025"))[0].text == "the 2025 report"
        async with server.client(lister) as client:
            assert await refusal(client.read_resource("data://report")) == DENIED
            assert await refusal(client.read_resource("data://reports/2025")) == DENIED


async def test_getting_a_prompt_needs_the_read_action(policy):
    reader = await policy.user("reader", READ_PROMPTS)
    lister = await policy.user("lister", LIST_PROMPTS)
    async with serve(policy, reader, lister) as server:
        async with server.client(reader) as client:
            prompt = await client.get_prompt("summarize")
            assert prompt.messages[0].content.text == "Summarize the 2025 report"
        async with server.client(lister) as client:
            assert await refusal(client.get_prompt("summarize")) == DENIED


async def test_a_completion_needs_the_read_action_on_what_it_completes(policy):
    prompt = PromptReference(name="summarize")
    template = ResourceTemplateReference(uri="data://reports/{year}")
    year = {"name": "year", "value": ""}
    prompts = await policy.user("prompts", COMPLETE, READ_PROMPTS)
    resources = await policy.user("resources", COMPLETE, READ_RESOURCES)
    reader = await policy.user("reader", READ_PROMPTS, READ_RESOURCES)
    async with serve(policy, prompts, resources, reader) as server:
        async with server.client(prompts) as client:
            assert (await client.complete(prompt, year)).values == ["2024", "2025"]
            assert await refusal(client.complete(template, year)) == DENIED
        async with server.client(resources) as client:
            assert (await client.complete(template, year)).values == ["2024", "2025"]
            assert await refusal(client.complete(prompt, year)) == DENIED
        async with server.client(reader) as client:
            assert await refusal(client.complete(prompt, year)) == DENIED


async def test_a_list_holds_only_what_the_user_may_use(policy):
    lists = (LIST_TOOLS, LIST_RESOURCES, LIST_PROMPTS)
    lister = await policy.user("lister", *lists)
    reader = await policy.user(
        "reader", *lists, call("read_file"), call("my-tool"), READ_RESOURCES, READ_PROMPTS
    )
    async with serve(policy, lister, reader) as server:
        async with server.client(lister) as client:
            for method in LISTS:
                assert await getattr(client, method)() == [], method
        async with server.client(reader) as client:
            assert {tool.name for tool in await client.list_tools()} == {"read_file", "my-tool"}
            assert [str(item.uri) for item in await client.list_resources()] == ["data://report"]
            templates = await client.list_resource_templates()
            assert [item.uri_template for item in templates] == ["data://reports/{year}"]
            assert [item.name for item in await client.list_prompts()] == ["summarize"]


async def test_a_list_needs_the_list_action(policy):
    user = await policy.user("reader", call("read_file"), READ_RESOURCES, READ_PROMPTS)
    async with serve(policy, user) as server, server.client(user) as client:
        for method in LISTS:
            assert await refusal(getattr(client, method)()) == DENIED, method


async def test_similar_tool_names_are_separate_permissions(policy):
    names = ("my_tool", "my-tool", "my.tool")
    users = {
        name: await policy.user(f"user{number}", LIST_TOOLS, call(name))
        for number, name in enumerate(names)
    }
    async with serve(policy, *users.values()) as server:
        for granted, user in users.items():
            async with server.client(user) as client:
                refusals = {name: await refusal(client.call_tool(name)) for name in names}
                assert refusals == {name: None if name == granted else DENIED for name in names}
                assert [tool.name for tool in await client.list_tools()] == [granted]
        assert server.ran == list(names)


async def test_changing_a_roles_permissions_takes_effect_on_an_open_connection(policy):
    user = await policy.user("editor", LIST_TOOLS)
    changed = policy.keys(call("delete_file"))
    async with serve(policy, user) as server, server.client(user) as client:

        async def allowed() -> bool:
            return await may_call(client, "delete_file")

        async def denied() -> bool:
            return not await allowed()

        assert await denied()
        await policy.permit.api.roles.assign_permissions(user, changed)
        await eventually(allowed, "the role's new permission allows the call")
        assert [tool.name for tool in await client.list_tools()] == ["delete_file"]

        await policy.permit.api.roles.remove_permissions(user, changed)
        await eventually(denied, "the call is denied without the permission")
        assert await client.list_tools() == []


async def test_changing_a_users_role_takes_effect_on_an_open_connection(policy):
    user = await policy.user("member", LIST_TOOLS)
    role = await policy.role("deleter", call("delete_file"))
    async with serve(policy, user) as server, server.client(user) as client:

        async def allowed() -> bool:
            return await may_call(client, "delete_file")

        async def denied() -> bool:
            return not await allowed()

        assert await denied()
        await policy.assign(user, role)
        await eventually(allowed, "the assigned role allows the call")

        await policy.unassign(user, role)
        await eventually(denied, "the call is denied without the role")
