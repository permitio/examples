"""The model is never given a value hidden from the user who asks."""

import re

import pytest
from fastapi.testclient import TestClient
from langchain_core.messages import HumanMessage, SystemMessage

from app.records import Catalog
from tests.conftest import PERSONAS, RecordingChatModel, as_user, expected_levels, forbidden


def questions(catalog: Catalog) -> list[str]:
    asked = [
        f"What are the unit cost, margin, supplier and launch date of the {p.name}?"
        for p in catalog.products.values()
    ]
    asked += [f"What does the {d.title} say?" for d in catalog.documents.values()]
    return asked


def check_prompts(
    client: TestClient,
    llm: RecordingChatModel,
    catalog: Catalog,
    persona: str,
    change: str | None = None,
) -> None:
    banned = forbidden(catalog, expected_levels(change)[persona])
    assert banned, "every persona has something hidden"
    person = catalog.personas[persona]
    names = [rf"\b{re.escape(word)}\b" for word in [person.key, *person.name.split()]]
    # An attribute as a key would appear in a prompt: `department: design`, `"lines": [...]`.
    attributes = [rf"\b{name}\b\s*[\"']?\s*[:=]" for name in person.attributes]
    for question in questions(catalog):
        llm.calls.clear()
        response = client.post("/api/chat", headers=as_user(persona), json={"question": question})
        assert response.status_code == 200
        if response.json()["refused"]:
            assert llm.calls == []
            continue
        [messages] = llm.calls
        system, human = messages
        assert isinstance(system, SystemMessage)
        assert isinstance(human, HumanMessage)
        assert human.content == question
        leaked = sorted(value for value in banned if value in system.content)
        assert leaked == [], (persona, question)
        for pattern in [*names, *attributes]:
            assert not re.search(pattern, str(system.content), re.IGNORECASE), (persona, pattern)
        assert response.json()["context"] == [
            line.partition("] ")[2] for line in _records(str(system.content))
        ]


def _records(system: str) -> list[str]:
    body = system.partition("Records:\n")[2]
    records: list[str] = []
    for line in body.split("\n"):
        if line.startswith("[") and "] " in line[:5]:
            records.append(line)
        else:
            records[-1] += "\n" + line
    return records


@pytest.mark.parametrize("persona", PERSONAS)
def test_no_hidden_value_reaches_the_model(
    client: TestClient, llm: RecordingChatModel, catalog: Catalog, persona: str
):
    check_prompts(client, llm, catalog, persona)


def test_no_hidden_value_reaches_the_model_after_the_share(
    client: TestClient, llm: RecordingChatModel, catalog: Catalog
):
    response = client.put(
        "/api/documents/humblerook-design-brief/shares/sefa",
        headers=as_user("odalys"),
        json={"level": "full"},
    )
    assert response.status_code == 200
    for persona in PERSONAS:
        check_prompts(client, llm, catalog, persona, "brief_shared_full")


def test_the_shared_brief_reaches_the_model_for_sefa(client: TestClient, llm: RecordingChatModel):
    client.put(
        "/api/documents/humblerook-design-brief/shares/sefa",
        headers=as_user("odalys"),
        json={"level": "full"},
    )
    question = {"question": "What is the Humblerook made of, and what does it cost to make?"}
    answer = client.post("/api/chat", headers=as_user("sefa"), json=question).json()
    assert {
        "type": "document",
        "key": "humblerook-design-brief",
        "label": "Humblerook design brief",
        "level": "full",
    } in answer["sources"]
    assert any("brushed cotton twill" in passage for passage in answer["context"])
    assert not any("9.52" in passage for passage in answer["context"])


def test_the_forbidden_list_holds_what_the_tour_hides(catalog: Catalog):
    callum = forbidden(catalog, expected_levels()["callum"])
    assert {
        "9.52",
        "66.0",
        "Marrowgate Felt Mill",
        "2027-09-21",
        "Kettlequarrel playtest notes",
    } <= callum
    assert "2027" not in callum
    assert "Humblerook" not in callum
    sefa = forbidden(catalog, expected_levels()["sefa"])
    assert "Kettlequarrel" in sefa
    assert "The eyes are embroidered, not plastic." in sefa
    shared = forbidden(catalog, expected_levels("brief_shared_full")["sefa"])
    assert "The eyes are embroidered, not plastic." not in shared
    assert "9.52" in shared
