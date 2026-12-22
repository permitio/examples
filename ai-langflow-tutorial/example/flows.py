"""The three flows of the Langflow tutorial, built from components, and their export to JSON.

Each flow takes a JWT (Text Input) and a message (Chat Input), turns the JWT into a user key with
JWT Validator, asks the PDP with Permissions Check, and routes the message with If-Else:

- Flight Search: `search` on `flight`.
- Flight Information: `info` on `flight`.
- Flight Booking: `create` on `booking`, plus Data Protection, which keeps the bookings (of the
  ones a booking API would return, `BOOKING_IDS` here) that the user may create.

Where the tutorial puts an agent, Astra DB, URL or API Request component on the allowed path,
these flows put a Prompt Template, so they run with no model and no other account. Connect those
components to the True output of If-Else in Langflow to get the full tutorial flows.

    uv run python -m example.flows         # writes flows/*.json, which Compose's Langflow loads
    uv run python -m example.flows --dev   # writes .flows-dev/*.json for Langflow on your machine
"""

import argparse
import json
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from lfx.components.flow_controls.conditional_router import ConditionalRouterComponent
from lfx.components.input_output import ChatInput, ChatOutput, TextInputComponent
from lfx.components.models_and_agents import PromptComponent
from lfx.graph.flow_builder import add_connection, layout_flow
from lfx.graph.flow_builder.layout import NODE_SPACING_Y
from lfx.graph.graph.base import Graph
from permit_langflow import (
    DataProtectionComponent,
    JWTValidatorComponent,
    PermissionsCheckComponent,
)

FLOWS_DIR = Path(__file__).resolve().parent.parent / 'flows'
DEV_FLOWS_DIR = Path(__file__).resolve().parent.parent / '.flows-dev'
# The addresses of the PDP and the JWKS server inside the Compose network.
COMPOSE_PDP_URL = 'http://pdp:7000'
COMPOSE_JWKS_URL = 'http://jwks:8080/jwks.json'
# The addresses that Compose publishes them on, which the docs tutorial uses.
DEV_PDP_URL = 'http://localhost:7766'
DEV_JWKS_URL = 'http://localhost:8080/jwks.json'
GRANTED_TEXT = 'Permission granted'
# Stand-in for the booking IDs that the tutorial's API Request component gets back.
BOOKING_IDS = ('booking-1001', 'booking-1002', 'booking-1003')
# Vertical distance between two nodes of a column on the canvas. `layout_flow` leaves 350 px,
# less than the height of Permissions Check and Data Protection, which then overlap.
CANVAS_ROW_SPACING = 600


@dataclass(frozen=True)
class FlowSpec:
    """One flow: its name, what it checks, and the template of its allowed answer."""

    flow_id: str
    name: str
    description: str
    action: str
    resource: str
    allowed_template: str


FLIGHT_SEARCH = FlowSpec(
    flow_id='6f1b3f1e-1a6e-4d0b-9a51-5d0f6c7a0001',
    name='Flight Search',
    description='Prompt filtering: only users allowed to search on flight reach the search.',
    action='search',
    resource='flight',
    allowed_template='Searching flights for: {query}',
)
FLIGHT_INFORMATION = FlowSpec(
    flow_id='6f1b3f1e-1a6e-4d0b-9a51-5d0f6c7a0002',
    name='Flight Information',
    description='Secure external access: only users allowed info on flight get policy answers.',
    action='info',
    resource='flight',
    allowed_template='Looking up the flight policy for: {query}',
)
FLIGHT_BOOKING = FlowSpec(
    flow_id='6f1b3f1e-1a6e-4d0b-9a51-5d0f6c7a0003',
    name='Flight Booking',
    description='Secure external access and response enforcement on booking.',
    action='create',
    resource='booking',
    allowed_template='Booking request: {query}\nBookings you may create: {allowed_ids}',
)
SPECS: tuple[FlowSpec, ...] = (FLIGHT_SEARCH, FLIGHT_INFORMATION, FLIGHT_BOOKING)


def build_graph(
    spec: FlowSpec, *, pdp_url: str = COMPOSE_PDP_URL, jwks_url: str = COMPOSE_JWKS_URL
) -> Graph:
    """The flow as a graph that lfx can run and Langflow can load."""
    token = TextInputComponent(_id='jwt_input')
    message = ChatInput(_id='chat_input')
    validator = JWTValidatorComponent(_id='jwt_validator')
    validator.set(jwt_token=token.text_response, jwks_url=jwks_url)
    check = PermissionsCheckComponent(_id='permissions_check')
    check.set(
        user_key=validator.validate_auth,
        action=spec.action,
        resource=spec.resource,
        pdp_url=pdp_url,
    )

    prompt = PromptComponent(_id='allowed_prompt')
    prompt_values: dict[str, Any] = {'query': message.message_response}
    if spec is FLIGHT_BOOKING:
        protection = DataProtectionComponent(_id='data_protection')
        protection.set(
            user_key=validator.validate_auth,
            action=spec.action,
            resource_type=spec.resource,
            filter_ids=list(BOOKING_IDS),
            pdp_url=pdp_url,
        )
        prompt_values['allowed_ids'] = protection.validate_auth
    prompt.set(template=spec.allowed_template, **prompt_values)

    router = ConditionalRouterComponent(_id='if_else')
    router.set(
        input_text=check.allowed_result,
        operator='contains',
        match_text=GRANTED_TEXT,
        true_case_message=prompt.build_prompt,
        false_case_message=check.denied_result,
    )
    allowed = ChatOutput(_id='allowed_output')
    allowed.set(input_value=router.true_response)
    denied = ChatOutput(_id='denied_output')
    denied.set(input_value=router.false_response)

    graph = Graph(flow_id=spec.flow_id, flow_name=spec.name)
    for component in (token, message, allowed, denied):
        graph.add_component(component)
    graph.prepare()
    return graph


def flow_json(
    spec: FlowSpec, *, pdp_url: str = COMPOSE_PDP_URL, jwks_url: str = COMPOSE_JWKS_URL
) -> dict[str, Any]:
    """The flow as the JSON Langflow imports, with the nodes laid out on the canvas."""
    graph = build_graph(spec, pdp_url=pdp_url, jwks_url=jwks_url)
    flow: dict[str, Any] = dict(graph.dump(spec.name, spec.description))
    flow['id'] = spec.flow_id
    _clear_connected_message_values(flow)
    _to_canvas_format(flow)
    layout_flow(flow)
    for node in flow['data']['nodes']:
        node['position']['y'] *= CANVAS_ROW_SPACING / NODE_SPACING_Y
    return flow


def _to_canvas_format(flow: dict[str, Any]) -> None:
    """Give the nodes and edges the fields Langflow's canvas needs to draw them.

    `Graph.dump()` writes what the runtime reads. The canvas also needs each node typed
    `genericNode` (otherwise it draws an empty box) and each edge with its id and its handles as
    strings (otherwise it drops the edge as invalid when the flow opens). `add_connection` writes
    edges the way the canvas does. The canvas also drops an edge into an advanced input, whose
    handle it hides, so every input an edge feeds (If-Else's Case True and Case False) is shown.
    """
    nodes = {node['id']: node for node in flow['data']['nodes']}
    for node in nodes.values():
        node['type'] = 'genericNode'
        node['data']['showNode'] = True
    dumped_edges = flow['data']['edges']
    flow['data']['edges'] = []
    for edge in dumped_edges:
        target_field = edge['data']['targetHandle']['fieldName']
        nodes[edge['target']]['data']['node']['template'][target_field]['advanced'] = False
        add_connection(
            flow,
            edge['source'],
            edge['data']['sourceHandle']['name'],
            edge['target'],
            edge['data']['targetHandle']['fieldName'],
        )


def _clear_connected_message_values(flow: dict[str, Any]) -> None:
    """Empty the inputs an edge feeds that hold a placeholder Message.

    lfx stores an empty Message, with the time of the export, in a connected Message input. The
    edge sets the value at run time, so an empty string keeps the file the same on every export.
    """
    nodes = {node['id']: node for node in flow['data']['nodes']}
    for edge in flow['data']['edges']:
        handle = edge['data']['targetHandle']
        field = nodes[handle['id']]['data']['node']['template'][handle['fieldName']]
        if isinstance(field.get('value'), dict):
            field['value'] = ''


def flow_path(spec: FlowSpec, directory: Path = FLOWS_DIR) -> Path:
    """Where the flow's JSON lives: `<directory>/<name>.json`."""
    return directory / f'{spec.name.lower().replace(" ", "_")}.json'


def render(
    spec: FlowSpec, *, pdp_url: str = COMPOSE_PDP_URL, jwks_url: str = COMPOSE_JWKS_URL
) -> str:
    """The flow's JSON file content."""
    flow = flow_json(spec, pdp_url=pdp_url, jwks_url=jwks_url)
    return json.dumps(flow, indent=2, sort_keys=True) + '\n'


def main(argv: list[str] | None = None) -> int:
    """Write every flow to `flows/`, or with `--dev` to `.flows-dev/`."""
    parser = argparse.ArgumentParser(description='Write the tutorial flows as Langflow JSON.')
    parser.add_argument(
        '--dev',
        action='store_true',
        help=f'point the flows at {DEV_PDP_URL} and {DEV_JWKS_URL}, and write them to .flows-dev/',
    )
    args = parser.parse_args(argv)
    directory, pdp_url, jwks_url = (
        (DEV_FLOWS_DIR, DEV_PDP_URL, DEV_JWKS_URL)
        if args.dev
        else (FLOWS_DIR, COMPOSE_PDP_URL, COMPOSE_JWKS_URL)
    )
    directory.mkdir(exist_ok=True)
    for spec in SPECS:
        path = flow_path(spec, directory)
        path.write_text(render(spec, pdp_url=pdp_url, jwks_url=jwks_url), encoding='utf-8')
        print(f'wrote {path}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
