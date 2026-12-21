import logging
import re
from collections.abc import Awaitable, Callable, Sequence
from fnmatch import fnmatchcase
from typing import Any, NamedTuple, TypeVar

import jwt
import mcp_types as mt
from fastmcp.exceptions import AuthorizationError, McpError, ValidationError
from fastmcp.prompts.base import Prompt, PromptResult
from fastmcp.resources.base import Resource, ResourceResult
from fastmcp.resources.template import ResourceTemplate
from fastmcp.server.dependencies import (
    extract_version_spec,
    get_access_token,
    get_http_headers,
    get_server,
)
from fastmcp.server.middleware import CallNext, Middleware, MiddlewareContext
from fastmcp.server.providers.addressing import parse_hashed_backend_name, tool_identity
from fastmcp.tools.base import Tool, ToolResult
from fastmcp.utilities.versions import VersionSpec
from jsonschema.exceptions import best_match
from jsonschema.validators import validator_for
from permit import Permit
from pydantic import ValidationError as PydanticValidationError
from referencing import Registry

from permit_fastmcp.middleware.config import IdentityMode, Settings
from permit_fastmcp.middleware.utils import generate_action_from_tool_name

logger = logging.getLogger("permit_fastmcp.middleware")

UNAUTHORIZED = -32010

# The Permit SDK's own limit is 300 seconds, and every request to the server waits for the PDP.
PDP_TIMEOUT_SECONDS = 10

# FastMCP gives each of these its own hook. Every other method is checked in on_message.
_COMPONENT_METHODS = frozenset(
    {
        "tools/call",
        "tools/list",
        "resources/read",
        "resources/list",
        "resources/templates/list",
        "prompts/get",
        "prompts/list",
    }
)

T = TypeVar("T")


class _Query(NamedTuple):
    """What one request asks Permit: an action, a resource type and its attributes."""

    action: str
    resource: str
    attributes: dict[str, Any]


async def _listed_tool_name(context: MiddlewareContext[mt.CallToolRequestParams]) -> str:
    """The name tools/list shows for the called tool.

    An app's UI calls its tools as `__<hash>_<name>`. That name is kept when the listed name
    belongs to a different tool, so that a grant for one never covers the other.
    """
    name = context.message.name
    hashed = parse_hashed_backend_name(name)
    if hashed is None or context.fastmcp_context is None:
        return name
    server = context.fastmcp_context.fastmcp
    # FastMCP too tries the plain name first.
    if await server.get_tool(name) is not None:
        return name
    tool = await server.get_tool_by_hash(*hashed)
    if tool is None:
        return name
    listed = await server.get_tool(tool.name)
    if listed is None or tool_identity(listed) != hashed[0]:
        return name
    return tool.name


async def _called_tool(message: mt.CallToolRequestParams) -> Tool | None:
    """The tool that FastMCP will run for the call, found the way FastMCP finds it."""
    requested = extract_version_spec(message.meta)
    version = VersionSpec(eq=requested) if requested else None
    server = get_server()
    tool = await server.get_tool(message.name, version)
    if tool is None and (hashed := parse_hashed_backend_name(message.name)):
        tool = await server.get_tool_by_hash(*hashed, version=version)
    return tool


async def _require_schema_types(message: mt.CallToolRequestParams) -> None:
    """Refuse arguments that don't match the tool's input schema.

    By default FastMCP converts them, so the tool would get the number 5 where Permit was asked
    about the string "5".

    Raises:
        ValidationError: If an argument doesn't match.
    """
    tool = await _called_tool(message)
    if tool is None:
        return  # FastMCP answers that it doesn't know the tool.
    # The empty registry keeps a schema's $ref from being fetched over the network.
    validator = validator_for(tool.parameters)(tool.parameters, registry=Registry())
    error = best_match(validator.iter_errors(message.arguments or {}))
    if error is not None:
        logger.warning("Refused a call of %s: its arguments don't match its schema", message.name)
        raise ValidationError(f"Invalid argument at {error.json_path}: {error.message}")


class PermitMcpMiddleware(Middleware):
    """Asks Permit before a FastMCP server handles a request.

    A request is refused with the JSON-RPC error -32010 "Unauthorized" when Permit denies it, when
    it carries no usable identity, and when Permit can't be asked. An argument given here wins
    over the same setting.

    Args:
        permit_client: The Permit client to use. By default one is made from the settings, which
            waits up to 10 seconds for the PDP.
        enable_audit_logging: Whether to log each decision.
        bypass_methods: The methods that skip authorization. An empty list skips none.
        permit_pdp_url: The PDP's address.
        permit_api_key: The Permit environment's API key.
        settings: The settings. By default they are read from the environment.

    Raises:
        ValueError: If a setting is invalid, or there is neither a client nor an API key.
        TypeError: If a subclass has the 0.1.x method ``_extract_principal_info``.
    """

    def __init__(
        self,
        permit_client: Permit | None = None,
        enable_audit_logging: bool | None = None,
        bypass_methods: list[str] | None = None,
        permit_pdp_url: str | None = None,
        permit_api_key: str | None = None,
        *,
        settings: Settings | None = None,
    ) -> None:
        super().__init__()
        # Ignoring it would check every request as another user than the subclass meant.
        if hasattr(self, "_extract_principal_info"):
            msg = (
                "_extract_principal_info is no longer called. Remove it, and find the user in "
                "a FastMCP TokenVerifier with identity_mode 'token'"
            )
            raise TypeError(msg)
        self._settings = settings or Settings()
        self._bypass_methods = (
            self._settings.bypassed_methods if bypass_methods is None else bypass_methods
        )
        self._audit = (
            self._settings.enable_audit_logging
            if enable_audit_logging is None
            else enable_audit_logging
        )
        if permit_client is None:
            api_key = permit_api_key or self._settings.permit_api_key
            if not api_key:
                msg = "set PERMIT_MCP_PERMIT_API_KEY, or pass permit_api_key or permit_client"
                raise ValueError(msg)
            permit_client = Permit(
                token=api_key,
                pdp=permit_pdp_url or self._settings.permit_pdp_url,
                pdp_timeout=PDP_TIMEOUT_SECONDS,
            )
        self._permit = permit_client

    async def on_message(
        self, context: MiddlewareContext[Any], call_next: CallNext[Any, Any]
    ) -> Any:  # noqa: ANN401 - FastMCP's signature
        """Check the methods that have no hook of their own."""
        method = context.method or "unknown"
        if method not in _COMPONENT_METHODS:
            component, _, verb = method.partition("/")
            await self._enforce(self._query(method, component, verb or "access"))
            if method == "completion/complete" and not self._is_bypassed(method):
                await self._enforce(self._completed_query(context.message))
        return await call_next(context)

    async def on_call_tool(
        self,
        context: MiddlewareContext[mt.CallToolRequestParams],
        call_next: CallNext[mt.CallToolRequestParams, ToolResult],
    ) -> ToolResult:
        """Check the tool's action, with the call's arguments as attributes."""
        message = context.message
        name = await _listed_tool_name(context)
        await self._enforce(self._tool_query(name, message.arguments or {}))
        if not self._is_bypassed("tools/call"):
            await _require_schema_types(message)
        return await call_next(context)

    async def check_resource_access(
        self, context: MiddlewareContext[mt.ReadResourceRequestParams]
    ) -> None:
        """Check a resource's read action. FastMCP also calls this before it lists skills."""
        await self._authorize(self._resource_query(str(context.message.uri)))

    async def on_read_resource(
        self,
        context: MiddlewareContext[mt.ReadResourceRequestParams],
        call_next: CallNext[mt.ReadResourceRequestParams, ResourceResult],
    ) -> ResourceResult:
        """Check the read action, with the URI as an attribute."""
        await self._enforce(self._resource_query(str(context.message.uri)))
        return await call_next(context)

    async def on_get_prompt(
        self,
        context: MiddlewareContext[mt.GetPromptRequestParams],
        call_next: CallNext[mt.GetPromptRequestParams, PromptResult],
    ) -> PromptResult:
        """Check the read action, with the prompt's name and arguments as attributes."""
        message = context.message
        await self._enforce(self._prompt_query(message.name, message.arguments or {}))
        return await call_next(context)

    async def on_list_tools(
        self,
        context: MiddlewareContext[mt.ListToolsRequest],
        call_next: CallNext[mt.ListToolsRequest, Sequence[Tool]],
    ) -> Sequence[Tool]:
        """Check the list action, then keep the tools the user may call."""
        await self._enforce(self._query("tools/list", "tools", "list"))
        tools = await call_next(context)
        return await self._visible(
            "tools/list", tools, lambda tool: self._tool_query(tool.name, {})
        )

    async def on_list_resources(
        self,
        context: MiddlewareContext[mt.ListResourcesRequest],
        call_next: CallNext[mt.ListResourcesRequest, Sequence[Resource]],
    ) -> Sequence[Resource]:
        """Check the list action, then keep the resources the user may read."""
        await self._enforce(self._query("resources/list", "resources", "list"))
        resources = await call_next(context)
        return await self._visible(
            "resources/list", resources, lambda item: self._resource_query(str(item.uri))
        )

    async def on_list_resource_templates(
        self,
        context: MiddlewareContext[mt.ListResourceTemplatesRequest],
        call_next: CallNext[mt.ListResourceTemplatesRequest, Sequence[ResourceTemplate]],
    ) -> Sequence[ResourceTemplate]:
        """Check the list action, then keep the templates the user may read."""
        method = "resources/templates/list"
        await self._enforce(self._query(method, "resources", "list"))
        templates = await call_next(context)
        return await self._visible(
            method, templates, lambda item: self._resource_query(item.uri_template)
        )

    async def on_list_prompts(
        self,
        context: MiddlewareContext[mt.ListPromptsRequest],
        call_next: CallNext[mt.ListPromptsRequest, Sequence[Prompt]],
    ) -> Sequence[Prompt]:
        """Check the list action, then keep the prompts the user may get."""
        await self._enforce(self._query("prompts/list", "prompts", "list"))
        prompts = await call_next(context)
        return await self._visible(
            "prompts/list", prompts, lambda item: self._prompt_query(item.name, {})
        )

    def _is_bypassed(self, method: str) -> bool:
        return any(fnmatchcase(method, pattern) for pattern in self._bypass_methods)

    def _query(self, method: str, component: str, verb: str, **attributes: object) -> _Query:
        settings = self._settings
        prefix = (
            f"{settings.mcp_server_name}_"
            if settings.prefix_resource_with_server_name
            else settings.resource_prefix
        )
        return _Query(
            settings.action_prefix + verb.replace("/", "-"),
            prefix + component,
            {"mcp_method": method, "resource_type": component, **attributes},
        )

    def _tool_query(self, name: str, arguments: dict[str, Any]) -> _Query:
        settings = self._settings
        attributes: dict[str, Any] = {"arguments": arguments}
        if settings.flatten_tool_arguments:
            prefix = settings.tool_argument_prefix
            attributes = {f"{prefix}{key}": value for key, value in arguments.items()}
        # Last, so that no argument can replace them.
        attributes |= {"tool_name": name, "mcp_method": "tools/call"}
        return _Query(generate_action_from_tool_name(name), settings.mcp_server_name, attributes)

    def _resource_query(self, uri: str) -> _Query:
        return self._query("resources/read", "resources", "read", resource_uri=uri)

    def _prompt_query(self, name: str, arguments: dict[str, str]) -> _Query:
        return self._query("prompts/get", "prompts", "read", prompt_name=name, arguments=arguments)

    def _completed_query(self, message: object) -> _Query:
        """The read query of the prompt or resource template that a completion is for."""
        try:
            ref = mt.CompleteRequestParams.model_validate(message).ref
        except PydanticValidationError as error:
            raise McpError(mt.INVALID_PARAMS, "Invalid request parameters") from error
        if isinstance(ref, mt.PromptReference):
            return self._prompt_query(ref.name, {})
        return self._resource_query(ref.uri)

    async def _enforce(self, query: _Query) -> None:
        """Authorize a request, and answer a refusal with the JSON-RPC error."""
        try:
            await self._authorize(query)
        except AuthorizationError as error:
            raise McpError(code=UNAUTHORIZED, message="Unauthorized", data=str(error)) from error

    async def _authorize(self, query: _Query) -> None:
        if self._is_bypassed(query.attributes["mcp_method"]):
            return
        user = None
        try:
            user = self._identify()
            resource = {"type": query.resource, "attributes": query.attributes}
            if not await self._ask(self._permit.check(user, query.action, resource)):
                raise AuthorizationError("denied by policy")
        except AuthorizationError as error:
            self._log(user, query, refusal=str(error))
            raise
        self._log(user, query)

    async def _visible(
        self, method: str, items: Sequence[T], query_of: Callable[[T], _Query]
    ) -> Sequence[T]:
        """Keep the items whose own query Permit allows."""
        if not items or not self._settings.filter_lists or self._is_bypassed(method):
            return items
        queries = [query_of(item) for item in items]
        # A list holds one kind of entry, so using any of them is the same method.
        if self._is_bypassed(queries[0].attributes["mcp_method"]):
            return items
        try:
            user = self._identify()
            decisions = await self._ask(
                self._permit.bulk_check(
                    [
                        {
                            "user": user,
                            "action": query.action,
                            "resource": {"type": query.resource, "attributes": query.attributes},
                        }
                        for query in queries
                    ]
                )
            )
        except AuthorizationError as error:
            raise McpError(code=UNAUTHORIZED, message="Unauthorized", data=str(error)) from error
        return [item for item, allowed in zip(items, decisions, strict=True) if allowed]

    async def _ask(self, answer: Awaitable[T]) -> T:
        """Permit's answer. The caller learns only that there was none, and the log says why."""
        try:
            return await answer
        except Exception as error:
            logger.exception("Permit could not be asked, so the request is refused")
            raise AuthorizationError("authorization service unavailable") from error

    def _identify(self) -> dict[str, Any]:
        """The user the request acts for.

        Raises:
            AuthorizationError: If the request doesn't prove who the user is.
        """
        settings = self._settings
        if settings.identity_mode is IdentityMode.fixed:
            return {"key": settings.identity_fixed_value}
        if settings.identity_mode is IdentityMode.token:
            token = get_access_token()
            if token is None:
                raise AuthorizationError("no verified access token")
            claims = {"sub": token.subject, **token.claims}
        else:
            value = get_http_headers(include_all=True).get(settings.identity_header.lower())
            if not value:
                raise AuthorizationError("no identity header")
            if settings.identity_mode is IdentityMode.header:
                return {"key": value}
            claims = self._decode(value)
        key = claims.get(settings.identity_jwt_field)
        if isinstance(key, int) and not isinstance(key, bool):
            key = str(key)
        if not isinstance(key, str) or not key:
            raise AuthorizationError("the token names no user")
        return {"key": key, "attributes": {"jwt": claims}}

    def _decode(self, header: str) -> dict[str, Any]:
        """The claims of the header's JWT, once its signature, expiry and audience are checked."""
        settings = self._settings
        match = re.match(settings.identity_header_regex, header)
        if match is None:
            raise AuthorizationError("malformed identity header")
        try:
            return jwt.decode(
                match[1],
                settings.identity_jwt_secret,
                algorithms=settings.jwt_algorithms,
                audience=settings.identity_jwt_audience,
            )
        except jwt.PyJWTError as error:
            logger.warning("Rejected a JWT: %s", error)
            raise AuthorizationError("invalid token") from error

    def _log(self, user: dict[str, Any] | None, query: _Query, refusal: str | None = None) -> None:
        if not self._audit:
            return
        logger.log(
            logging.INFO if refusal is None else logging.WARNING,
            "%s MCP request | User: %s | Method: %s | Resource: %s | Action: %s%s",
            "Authorized" if refusal is None else "Denied",
            user["key"] if user else None,
            query.attributes["mcp_method"],
            query.resource,
            query.action,
            "" if refusal is None else f" | Reason: {refusal}",
        )
