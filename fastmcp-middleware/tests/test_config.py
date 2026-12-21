import pytest

from permit_fastmcp.middleware.config import Settings
from permit_fastmcp.middleware.middleware import PermitMcpMiddleware


@pytest.mark.parametrize(
    ("values", "message"),
    [
        ({"identity_mode": "jwt"}, "PERMIT_MCP_IDENTITY_JWT_SECRET"),
        (
            {
                "identity_mode": "jwt",
                "identity_jwt_secret": "s",
                "jwt_algorithms": ["HS256", "RS256"],
            },
            "PERMIT_MCP_JWT_ALGORITHMS",
        ),
        (
            {"identity_mode": "jwt", "identity_jwt_secret": "s", "jwt_algorithms": ["none"]},
            "PERMIT_MCP_JWT_ALGORITHMS",
        ),
        (
            {
                "identity_mode": "jwt",
                "identity_jwt_secret": "s",
                "identity_header_regex": "Bearer .+",
            },
            "PERMIT_MCP_IDENTITY_HEADER_REGEX must have a group",
        ),
        (
            {
                "identity_mode": "jwt",
                "identity_jwt_secret": "s",
                "identity_header_regex": "Bearer (.+",
            },
            "PERMIT_MCP_IDENTITY_HEADER_REGEX is not a valid",
        ),
        ({"identity_mode": "header"}, "PERMIT_MCP_IDENTITY_HEADER"),
        ({"identity_mode": "fixed", "identity_fixed_value": ""}, "IDENTITY_FIXED_VALUE"),
        ({"identity_mode": "source"}, "identity_mode"),
    ],
)
def test_an_unsafe_identity_setup_does_not_start(values, message):
    with pytest.raises(ValueError, match=message):
        Settings(**values)


def test_the_environment_configures_the_permit_client(monkeypatch):
    monkeypatch.setenv("PERMIT_MCP_PERMIT_API_KEY", "key")
    monkeypatch.setenv("PERMIT_MCP_PERMIT_PDP_URL", "http://pdp.test:7000")
    config = PermitMcpMiddleware()._permit.config
    assert (config.token, config.pdp) == ("key", "http://pdp.test:7000")


def test_arguments_win_over_the_environment(monkeypatch):
    monkeypatch.setenv("PERMIT_MCP_PERMIT_API_KEY", "key")
    monkeypatch.setenv("PERMIT_MCP_PERMIT_PDP_URL", "http://pdp.test:7000")
    middleware = PermitMcpMiddleware(permit_pdp_url="http://other.test", permit_api_key="other")
    config = middleware._permit.config
    assert (config.token, config.pdp) == ("other", "http://other.test")


def test_a_missing_api_key_does_not_start():
    with pytest.raises(ValueError, match="PERMIT_MCP_PERMIT_API_KEY"):
        PermitMcpMiddleware()


def test_a_subclass_that_overrides_the_old_identity_method_does_not_start():
    class Custom(PermitMcpMiddleware):
        def _extract_principal_info(self, context):
            return "alice", {}

    with pytest.raises(TypeError, match="_extract_principal_info"):
        Custom(permit_api_key="key")


def test_other_variables_in_the_env_file_are_ignored(tmp_path):
    (tmp_path / ".env").write_text("OTHER=1\nPERMIT_MCP_MCP_SERVER_NAME=shop\n")
    assert Settings().mcp_server_name == "shop"
