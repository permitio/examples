"""The demo's two flows, built from components, and their export to the JSON Langflow loads.

- Diagnoses Ingestion: Create Records turns `<id>:<text>` lines into records, Ollama Embeddings
  embeds them, and PGVector stores them with the ID as metadata.
- Medical RAG Chat: the question searches PGVector; Permit Filter keeps the diagnoses the user may
  `view`; Parser turns them into the prompt's context; Ollama answers from that context only.
  A second Chat Output shows the context, so you can see what Permit let through.

    uv run python -m example.flows   # writes flows/*.json, which Langflow loads at start
"""

import json
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from lfx.components.input_output import ChatInput, ChatOutput
from lfx.components.models_and_agents import PromptComponent
from lfx.components.processing.parser import ParserComponent
from lfx.graph.flow_builder import add_connection
from lfx.graph.graph.base import Graph
from lfx_bundles.pgvector import PGVectorStoreComponent
from lfx_ollama.components.ollama import ChatOllamaComponent, OllamaEmbeddingsComponent

from example import policy
from example.components import load_component_module

FLOWS_DIR = Path(__file__).resolve().parent.parent / 'flows'
# The addresses of the services inside the Compose network.
COMPOSE_PDP_URL = 'http://pdp:7000'
COMPOSE_OLLAMA_URL = 'http://ollama:11434'
# Global variables (Langflow reads them from the environment) that hold the secrets.
PERMIT_API_KEY_VARIABLE = 'PERMIT_API_KEY'
PGVECTOR_URL_VARIABLE = 'PGVECTOR_URL'
# The Ollama models docker-compose.yml pulls.
EMBEDDING_MODEL = 'all-minilm:22m'
CHAT_MODEL = 'qwen2.5:1.5b'
COLLECTION = 'diagnoses'
ID_FIELD = 'diagnosis_id'
DEFAULT_USER = 'bartosz@health.app'
CONTEXT_SENDER = 'Permit Filter'
# More than the number of diagnoses: the search finds them all, and Permit decides.
SEARCH_RESULTS = 10
PROMPT_TEMPLATE = """{context}

---
You are a doctor's assistant and help to retrieve information about patients' diagnoses.
Given the patients' diagnoses above, answer the question as best as possible.
Use only the diagnoses above. The retrieved diagnoses may belong to multiple patients.

Question: {question}

Answer: """


@dataclass(frozen=True)
class FlowSpec:
    """One flow: its ID, name and description."""

    flow_id: str
    name: str
    description: str


INGESTION = FlowSpec(
    flow_id='0c5b7e9a-4f0e-4d8e-9a3c-7b1d2e3f4a01',
    name='Diagnoses Ingestion',
    description='Stores the diagnoses in PGVector, each with its diagnosis_id as metadata.',
)
CHAT = FlowSpec(
    flow_id='0c5b7e9a-4f0e-4d8e-9a3c-7b1d2e3f4a02',
    name='Medical RAG Chat',
    description='Answers from the diagnoses Permit lets the user view (ReBAC).',
)
SPECS: tuple[FlowSpec, ...] = (INGESTION, CHAT)


def diagnosis_lines() -> list[str]:
    """`<id>:<text>` for each diagnosis of the policy."""
    return [f'{key}:{text}' for key, text in policy.DIAGNOSIS_TEXTS.items()]


def _embeddings(component_id: str, ollama_url: str) -> OllamaEmbeddingsComponent:
    # lfx declares this component on LCModelComponent, whose abstract build_model it does not
    # implement (it builds embeddings). Python does not enforce the abstract method here.
    embeddings = OllamaEmbeddingsComponent(_id=component_id)  # ty: ignore[abstract-class-instantiation]
    embeddings.set(model_name=EMBEDDING_MODEL, base_url=ollama_url)
    return embeddings


def build_ingestion(*, ollama_url: str = COMPOSE_OLLAMA_URL) -> Graph:
    """Create Records -> PGVector, with Ollama Embeddings."""
    create_records = load_component_module('create_records')
    records = create_records.CreateRecordsComponent(_id='create_records')
    records.set(lines=diagnosis_lines(), id_field=ID_FIELD)
    store = PGVectorStoreComponent(_id='ingest_store')
    store.set(
        pg_server_url=PGVECTOR_URL_VARIABLE,
        collection_name=COLLECTION,
        ingest_data=records.create_records,
        embedding=_embeddings('ingest_embeddings', ollama_url).build_embeddings,
    )
    graph = Graph(flow_id=INGESTION.flow_id, flow_name=INGESTION.name)
    graph.add_component(store)
    graph.prepare()
    return graph


def build_chat(
    *,
    pdp_url: str = COMPOSE_PDP_URL,
    ollama_url: str = COMPOSE_OLLAMA_URL,
    user: str = DEFAULT_USER,
) -> Graph:
    """Chat Input -> PGVector -> Permit Filter -> Parser -> Prompt -> Ollama -> Chat Output."""
    permit_filter_module = load_component_module('permit_filter')

    question = ChatInput(_id='chat_input')
    store = PGVectorStoreComponent(_id='search_store')
    store.set(
        pg_server_url=PGVECTOR_URL_VARIABLE,
        collection_name=COLLECTION,
        search_query=question.message_response,
        embedding=_embeddings('search_embeddings', ollama_url).build_embeddings,
        number_of_results=SEARCH_RESULTS,
    )
    permit_filter = permit_filter_module.PermitFilterComponent(_id='permit_filter')
    permit_filter.set(
        records=store.search_documents,
        user=user,
        action=policy.VIEW,
        resource_type=policy.DIAGNOSIS,
        id_field=ID_FIELD,
        pdp_url=pdp_url,
        api_key=PERMIT_API_KEY_VARIABLE,
    )
    parser = ParserComponent(_id='context_parser')
    parser.set(input_data=permit_filter.filter_records, pattern='- {text}')
    prompt = PromptComponent(_id='prompt')
    prompt.set(
        template=PROMPT_TEMPLATE,
        context=parser.parse_combined_text,
        question=question.message_response,
    )
    model = ChatOllamaComponent(_id='chat_model')
    model.set(
        input_value=prompt.build_prompt, base_url=ollama_url, model_name=CHAT_MODEL, temperature=0.1
    )
    answer = ChatOutput(_id='answer_output')
    answer.set(input_value=model.text_response)
    context = ChatOutput(_id='context_output')
    context.set(input_value=parser.parse_combined_text, sender_name=CONTEXT_SENDER)

    graph = Graph(flow_id=CHAT.flow_id, flow_name=CHAT.name)
    for component in (question, answer, context):
        graph.add_component(component)
    graph.prepare()
    return graph


def build_graph(spec: FlowSpec) -> Graph:
    """The flow as a graph that lfx can run and Langflow can load."""
    return build_ingestion() if spec is INGESTION else build_chat()


# Where each node sits on the canvas: columns 400 apart (nodes are 320 wide), and a node under
# another one 60 below it. lfx's `layout_flow` stacks nodes 350 apart, so tall ones overlap.
_POSITIONS: dict[str, tuple[int, int]] = {
    'ingest_embeddings': (0, 0),
    'create_records': (0, 350),
    'ingest_store': (400, 140),
    'chat_input': (0, 0),
    'search_embeddings': (0, 270),
    'search_store': (400, 0),
    'permit_filter': (800, 0),
    'context_parser': (1200, 0),
    'prompt': (1600, 0),
    'context_output': (1600, 500),
    'chat_model': (2000, 0),
    'answer_output': (2400, 0),
}


# The secret inputs that name a global variable rather than hold a value.
_VARIABLE_FIELDS = {('ingest_store', 'pg_server_url'), ('search_store', 'pg_server_url')}
_VARIABLE_FIELDS |= {('permit_filter', 'api_key')}


def flow_json(spec: FlowSpec) -> dict[str, Any]:
    """The flow as the JSON Langflow imports, with the nodes laid out on the canvas."""
    flow: dict[str, Any] = dict(build_graph(spec).dump(spec.name, spec.description))
    flow['id'] = spec.flow_id
    _clear_connected_message_values(flow)
    _to_canvas_format(flow)
    for node in flow['data']['nodes']:
        for name, field in node['data']['node']['template'].items():
            if isinstance(field, dict) and 'load_from_db' in field:
                field['load_from_db'] = (node['id'], name) in _VARIABLE_FIELDS
    for node in flow['data']['nodes']:
        x, y = _POSITIONS[node['id']]
        node['position'] = {'x': x, 'y': y}
    return flow


def _to_canvas_format(flow: dict[str, Any]) -> None:
    """Give the nodes and edges the fields Langflow's canvas needs to draw them.

    `Graph.dump()` writes what the runtime reads. The canvas also needs each node typed
    `genericNode` (otherwise it draws an empty box) and each edge with its id and its handles as
    strings (otherwise it drops the edge as invalid when the flow opens). `add_connection` writes
    edges the way the canvas does. The canvas also drops an edge into an advanced input, whose
    handle it hides, so every input an edge feeds is shown.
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
            target_field,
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


def flow_path(spec: FlowSpec) -> Path:
    """Where the flow's JSON lives: `flows/<name>.json`."""
    return FLOWS_DIR / f'{spec.name.lower().replace(" ", "_")}.json'


def render(spec: FlowSpec) -> str:
    """The flow's JSON file content."""
    return json.dumps(flow_json(spec), indent=2, sort_keys=True) + '\n'


def main() -> int:
    """Write every flow to `flows/`."""
    FLOWS_DIR.mkdir(exist_ok=True)
    for spec in SPECS:
        path = flow_path(spec)
        path.write_text(render(spec), encoding='utf-8')
        print(f'wrote {path}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
