import re
from enum import StrEnum
from typing import Self

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class IdentityMode(StrEnum):
    """Where the middleware takes the user's key from."""

    token = "token"  # noqa: S105 - a mode's name, not a password
    jwt = "jwt"
    header = "header"
    fixed = "fixed"


class Settings(BaseSettings):
    """The middleware's settings.

    Each one is read from the environment variable ``PERMIT_MCP_<NAME>``, or from ``.env`` in the
    working directory. Lists are JSON.
    """

    model_config = SettingsConfigDict(
        env_prefix="PERMIT_MCP_", env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    permit_pdp_url: str = "http://localhost:7766"
    permit_api_key: str = Field(default="", repr=False)

    # Methods that skip authorization. `*` matches any text.
    bypassed_methods: list[str] = ["initialize", "server/discover", "ping", "notifications/*"]

    # The resource of tool calls, and the prefix of every other resource.
    mcp_server_name: str = "mcp_server"
    prefix_resource_with_server_name: bool = True
    # The resource prefix when prefix_resource_with_server_name is off.
    resource_prefix: str = "mcp_"
    # Added to every action except tool names.
    action_prefix: str = ""

    flatten_tool_arguments: bool = True
    tool_argument_prefix: str = "arg_"
    # Leave out of lists the entries the user may not use.
    filter_lists: bool = True

    identity_mode: IdentityMode = IdentityMode.token
    # The claim that holds the user's key, in `token` and `jwt` modes.
    identity_jwt_field: str = "sub"
    identity_header: str = "Authorization"
    # Matched from the start of the header. Its first group is the JWT.
    identity_header_regex: str = r"[Bb]earer (.+)"
    identity_jwt_secret: str = Field(default="", repr=False)
    identity_jwt_audience: str | None = None
    jwt_algorithms: list[str] = ["HS256"]
    identity_fixed_value: str = "client"

    enable_audit_logging: bool = True

    @model_validator(mode="after")
    def _check_identity(self) -> Self:
        if self.identity_mode is IdentityMode.jwt:
            if not self.identity_jwt_secret:
                msg = "identity_mode 'jwt' needs PERMIT_MCP_IDENTITY_JWT_SECRET"
                raise ValueError(msg)
            symmetric = {algorithm.startswith("HS") for algorithm in self.jwt_algorithms}
            if len(symmetric) != 1 or "none" in map(str.lower, self.jwt_algorithms):
                msg = (
                    "PERMIT_MCP_JWT_ALGORITHMS must list only HS* algorithms (a shared secret) "
                    "or only public key algorithms"
                )
                raise ValueError(msg)
            try:
                groups = re.compile(self.identity_header_regex).groups
            except re.error as error:
                msg = f"PERMIT_MCP_IDENTITY_HEADER_REGEX is not a valid pattern: {error}"
                raise ValueError(msg) from error
            if not groups:
                msg = "PERMIT_MCP_IDENTITY_HEADER_REGEX must have a group that holds the JWT"
                raise ValueError(msg)
        if (
            self.identity_mode is IdentityMode.header
            and self.identity_header.lower() == "authorization"
        ):
            msg = (
                "identity_mode 'header' needs PERMIT_MCP_IDENTITY_HEADER: the header your "
                "proxy sets to the user's key"
            )
            raise ValueError(msg)
        if self.identity_mode is IdentityMode.fixed and not self.identity_fixed_value:
            msg = "identity_mode 'fixed' needs PERMIT_MCP_IDENTITY_FIXED_VALUE"
            raise ValueError(msg)
        return self
