"""Runs the shipped flows with lfx: a real JWKS server and real tokens, the PDP mocked."""

import itertools
import json
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from lfx.graph.graph.base import Graph
from permit import Permit

from example import flows
from example.flows import FLIGHT_BOOKING, FLIGHT_INFORMATION, FLIGHT_SEARCH, SPECS, FlowSpec
from tests.conftest import JwksServer

# What the mocked PDP allows: the tutorial's policy for its two test users.
ALLOWED = {
    ('user-001', 'search', 'flight'),
    ('user-001', 'info', 'flight'),
    ('user-001', 'create', 'booking'),
}
# The one booking the mocked PDP refuses, so the flow shows that Data Protection filters.
REFUSED_BOOKING = 'booking-1002'


API_KEY = 'test-environment-key'


def assert_connected(permit: Permit) -> None:
    """The client the flow built: the key from the global variable, the PDP from the flow."""
    assert (permit.config.token, permit.config.pdp) == (API_KEY, flows.COMPOSE_PDP_URL)


async def fake_check(permit: Permit, user: str, action: str, resource: dict[str, str]) -> bool:
    assert_connected(permit)
    return (user, action, resource['type']) in ALLOWED


async def fake_bulk_check(permit: Permit, checks: list[dict[str, Any]]) -> list[bool]:
    assert_connected(permit)
    return [
        (check['user'], check['action'], check['resource']['type']) in ALLOWED
        and check['resource']['key'] != REFUSED_BOOKING
        for check in checks
    ]


@pytest.fixture
def pdp() -> Iterator[None]:
    with (
        patch.object(Permit, 'check', fake_check),
        patch.object(Permit, 'bulk_check', fake_bulk_check),
    ):
        yield


@pytest.fixture(autouse=True)
def permit_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    """The global variable the components' API Key field names."""
    monkeypatch.setenv('PERMIT_API_KEY', API_KEY)


def graph_from_json(spec: FlowSpec, jwks_url: str) -> Graph:
    """The flow as Langflow loads it from flows/, pointed at the test JWKS server."""
    flow = json.loads(flows.flow_path(spec).read_text(encoding='utf-8'))
    for node in flow['data']['nodes']:
        if node['id'] == 'jwt_validator':
            node['data']['node']['template']['jwks_url']['value'] = jwks_url
    return Graph.from_payload(flow['data'], flow_id=spec.flow_id, flow_name=spec.name)


def graph_from_code(spec: FlowSpec, jwks_url: str) -> Graph:
    return flows.build_graph(spec, jwks_url=jwks_url)


async def run(graph: Graph, token: str, message: str) -> dict[str, str]:
    """Run the flow and return the text of each Chat Output that ran."""
    graph.get_vertex('jwt_input').update_raw_params({'input_value': token}, overwrite=True)
    graph.get_vertex('chat_input').update_raw_params({'input_value': message}, overwrite=True)
    texts: dict[str, str] = {}
    async for result in graph.async_start(fallback_to_env_vars=True):
        vertex = getattr(result, 'vertex', None)
        if vertex is not None and vertex.id.endswith('_output'):
            texts[vertex.id] = vertex.built_object['message'].text
    return texts


BUILDERS = pytest.mark.parametrize('build', [graph_from_code, graph_from_json])


@BUILDERS
@pytest.mark.parametrize(
    ('spec', 'answer'),
    [
        (FLIGHT_SEARCH, 'Searching flights for: Flights from NYC to LA'),
        (FLIGHT_INFORMATION, 'Looking up the flight policy for: Flights from NYC to LA'),
        (
            FLIGHT_BOOKING,
            'Booking request: Flights from NYC to LA\n'
            'Bookings you may create: booking-1001,booking-1003',
        ),
    ],
)
async def test_allowed_user_gets_the_allowed_path(
    pdp: None,
    jwks_server: JwksServer,
    make_token: Callable[..., str],
    build: Callable[[FlowSpec, str], Graph],
    spec: FlowSpec,
    answer: str,
) -> None:
    texts = await run(build(spec, jwks_server.url), make_token(), 'Flights from NYC to LA')

    assert texts == {'allowed_output': answer}


@BUILDERS
@pytest.mark.parametrize('spec', SPECS)
async def test_denied_user_gets_the_denial(
    pdp: None,
    jwks_server: JwksServer,
    make_token: Callable[..., str],
    build: Callable[[FlowSpec, str], Graph],
    spec: FlowSpec,
) -> None:
    token = make_token({'sub': 'user-002'})

    texts = await run(build(spec, jwks_server.url), token, 'Book a ticket')

    assert texts == {
        'denied_output': f'Permission denied for user-002 to {spec.action} on {spec.resource}'
    }


async def test_an_invalid_token_stops_the_flow_before_the_pdp(
    jwks_server: JwksServer, make_token: Callable[..., str]
) -> None:
    graph = graph_from_code(FLIGHT_SEARCH, jwks_server.url)
    check = AsyncMock()

    with patch.object(Permit, 'check', check), pytest.raises(Exception, match='JWT'):
        await run(graph, 'not-a-jwt', 'Flights from NYC to LA')

    check.assert_not_awaited()


@pytest.mark.parametrize('spec', SPECS)
def test_flow_files_match_the_code(spec: FlowSpec) -> None:
    on_disk = flows.flow_path(spec).read_text(encoding='utf-8')

    assert on_disk == flows.render(spec), 'Run `uv run python -m example.flows` and commit flows/'


def handle_string(handle: dict[str, Any]) -> str:
    """A handle as Langflow's canvas writes it: sorted keys, no spaces, `œ` for quotes."""
    return json.dumps(handle, sort_keys=True, separators=(',', ':')).replace('"', 'œ')


@pytest.mark.parametrize('spec', SPECS)
def test_flow_files_open_on_the_canvas_with_every_edge(spec: FlowSpec) -> None:
    flow = json.loads(flows.flow_path(spec).read_text(encoding='utf-8'))
    nodes = {node['id']: node for node in flow['data']['nodes']}

    assert {node['type'] for node in nodes.values()} == {'genericNode'}
    for edge in flow['data']['edges']:
        source, target = edge['data']['sourceHandle'], edge['data']['targetHandle']
        assert edge['sourceHandle'] == handle_string(source)
        assert edge['targetHandle'] == handle_string(target)
        assert edge['id'] == (
            f'reactflow__edge-{edge["source"]}{edge["sourceHandle"]}'
            f'-{edge["target"]}{edge["targetHandle"]}'
        )
        assert source['dataType'] == nodes[edge['source']]['data']['type']
        field = nodes[edge['target']]['data']['node']['template'][target['fieldName']]
        assert field['advanced'] is False, f'{target["fieldName"]} is hidden on the canvas'


@pytest.mark.parametrize('spec', SPECS)
def test_flow_nodes_do_not_overlap_in_a_column(spec: FlowSpec) -> None:
    flow = json.loads(flows.flow_path(spec).read_text(encoding='utf-8'))
    columns: dict[float, list[float]] = {}
    for node in flow['data']['nodes']:
        columns.setdefault(node['position']['x'], []).append(node['position']['y'])

    for ys in columns.values():
        ys.sort()
        gaps = [lower - upper for upper, lower in itertools.pairwise(ys)]
        assert all(gap >= flows.CANVAS_ROW_SPACING for gap in gaps)


def test_dev_flows_point_at_the_published_ports(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(flows, 'DEV_FLOWS_DIR', tmp_path)

    assert flows.main(['--dev']) == 0

    for spec in SPECS:
        flow = json.loads(flows.flow_path(spec, tmp_path).read_text(encoding='utf-8'))
        nodes = {node['id']: node['data']['node']['template'] for node in flow['data']['nodes']}
        assert nodes['jwt_validator']['jwks_url']['value'] == flows.DEV_JWKS_URL
        assert nodes['permissions_check']['pdp_url']['value'] == flows.DEV_PDP_URL
        assert flow['id'] == spec.flow_id
