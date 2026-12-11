from tests.manifests import ROOT, load_yaml


def test_the_pdp_needs_a_key_and_defaults_to_permit_cloud() -> None:
    environment = load_yaml("docker-compose/docker-compose.yml")["services"]["pdp"]["environment"]
    assert environment["PDP_API_KEY"].startswith("${PERMIT_API_KEY:?")
    assert environment["PDP_CONTROL_PLANE"] == "${PERMIT_API_URL:-https://api.permit.io}"


def test_the_pdp_port_is_local_only_and_health_checked() -> None:
    pdp = load_yaml("docker-compose/docker-compose.yml")["services"]["pdp"]
    assert pdp["ports"] == ["127.0.0.1:${PDP_PORT:-7766}:7000"]
    assert "http://127.0.0.1:7000/healthy" in pdp["healthcheck"]["test"]


def test_env_example_lists_every_variable_with_an_empty_key() -> None:
    lines = (ROOT / "docker-compose/.env.example").read_text().splitlines()
    settings = dict(
        line.split("=", 1) for line in lines if line.strip() and not line.startswith("#")
    )
    assert settings == {
        "PERMIT_API_KEY": "",
        "PERMIT_API_URL": "https://api.permit.io",
        "PDP_PORT": "7766",
    }
