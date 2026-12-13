import json
from pathlib import Path

import httpx
import pytest
from pydantic import SecretStr

from app import setup
from app.settings import PermitSettings, load_llm_settings, load_permit_settings

FULL_ENV = {
    "PERMIT_API_KEY": "permit_key_test",
    "PERMIT_PDP_URL": "http://pdp:7000",
    "LLM_BASE_URL": "http://ollama:11434/v1",
    "LLM_API_KEY": "ollama",
    "LLM_MODEL": "qwen2.5:1.5b",
    "EMBEDDING_MODEL": "all-minilm:22m",
}


@pytest.mark.parametrize("missing", ["PERMIT_API_KEY", "PERMIT_PDP_URL"])
def test_a_missing_permit_setting_is_named(missing: str):
    env = {k: v for k, v in FULL_ENV.items() if k != missing}
    with pytest.raises(RuntimeError, match=missing):
        load_permit_settings(env)


@pytest.mark.parametrize("missing", ["LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL", "EMBEDDING_MODEL"])
def test_a_missing_model_setting_is_named(missing: str):
    env = {k: v for k, v in FULL_ENV.items() if k != missing} | {missing: "  "}
    with pytest.raises(RuntimeError, match=missing):
        load_llm_settings(env)


def test_settings_default_to_permit_cloud_and_hide_keys():
    permit = load_permit_settings(FULL_ENV)
    assert permit.api_url == "https://api.permit.io"
    assert "permit_key_test" not in repr(permit)
    assert "SecretStr('**********')" in repr(load_llm_settings(FULL_ENV).api_key)


def test_terraform_gets_the_key_from_the_environment_not_argv(tmp_path: Path):
    settings = PermitSettings(
        api_key=SecretStr("permit_key_test"), api_url="http://permit", pdp_url="http://pdp"
    )
    calls: list[tuple[list[str], dict[str, str]]] = []

    def run(args: list[str], *, check: bool, env: dict[str, str]) -> None:
        assert check
        calls.append((args, env))

    setup.apply_policy(settings, tmp_path / "state.tfstate", run=run)
    assert [args[2] for args, _ in calls] == ["init", "apply"]
    assert "-lockfile=readonly" in calls[0][0]
    for args, env in calls:
        assert not any("permit_key_test" in arg for arg in args)
        assert env["TF_VAR_permit_api_key"] == "permit_key_test"
        assert env["TF_VAR_permit_api_url"] == "http://permit"


def test_first_difference_names_the_cell():
    expected: setup.Matrix = {"sefa": {"humblerook": "masked", "kettlequarrel": None}}
    assert setup.first_difference(expected, expected) is None
    actual: setup.Matrix = {"sefa": {"humblerook": "masked", "kettlequarrel": "name"}}
    assert setup.first_difference(expected, actual) == (
        "sefa on kettlequarrel: expected no access, got name"
    )


def test_skip_permit_setup_writes_nothing(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("SKIP_PERMIT_SETUP", "1")
    monkeypatch.delenv("PERMIT_API_KEY", raising=False)
    setup.main()


def test_the_fixture_holds_the_expected_matrix():
    """The fixture CI replays was recorded from a PDP that gave exactly the expected levels."""
    api = Path(__file__).resolve().parents[1]
    fixture = json.loads((api / "e2e" / "pdp_fixture.json").read_text())
    expected = setup.load_expected()
    for user, row in fixture["states"]["seed"]["decisions"].items():
        for resource, answers in row.items():
            allowed = [lv for lv in ("full", "masked", "name") if answers[f"view_{lv}"]]
            assert (allowed[0] if allowed else None) == expected["seed"][user][
                resource.partition(":")[2]
            ]


def test_the_stand_in_refuses_what_it_did_not_record(pdp_url: str):
    check = {
        "user": {"key": "mallory"},
        "action": "view_full",
        "resource": {"type": "product", "key": "humblerook"},
    }
    assert httpx.post(f"{pdp_url}/allowed", json=check).status_code == 500
    write = {
        "user": "sefa",
        "role": "full_reader",
        "resource_instance": "document:mossby-costing",
        "tenant": "default",
    }
    assert httpx.post(f"{pdp_url}/facts/role_assignments", json=write).status_code == 500
    assert httpx.get(f"{pdp_url}/nothing").status_code == 404
    perms = {"user": {"key": "sefa"}, "resource_types": ["product"]}
    assert httpx.post(f"{pdp_url}/user-permissions", json=perms).status_code == 500
