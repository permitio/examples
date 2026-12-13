from typing import Any, cast

import pytest

from app.records import Catalog
from app.redaction import LEVELS, Level, render, to_passage
from tests.conftest import field_values

PRODUCT_STATES = {
    "full": ["shown"] * 10,
    "masked": ["shown"] * 6 + ["partial", "withheld", "withheld", "withheld"],
    "name": ["shown"] * 3 + ["withheld"] * 7,
}
DOCUMENT_STATES = {
    "full": ["shown"] * 5,
    "masked": ["shown"] * 4 + ["withheld"],
    "name": ["shown"] * 3 + ["withheld"] * 2,
}
PRODUCT_FIELDS = [
    "name", "line", "stage", "description", "age_range", "retail_price",
    "launch_date", "unit_cost", "margin_pct", "supplier",
]  # fmt: skip
DOCUMENT_FIELDS = ["title", "type", "product", "summary", "body"]


@pytest.mark.parametrize("level", LEVELS)
def test_product_fields_per_level(catalog: Catalog, level: Level):
    rendered = render(catalog.products["humblerook"], level)
    assert [f.name for f in rendered.fields] == PRODUCT_FIELDS
    assert [f.state for f in rendered.fields] == PRODUCT_STATES[level]


@pytest.mark.parametrize("level", LEVELS)
def test_document_fields_per_level(catalog: Catalog, level: Level):
    rendered = render(catalog.documents["humblerook-design-brief"], level)
    assert [f.name for f in rendered.fields] == DOCUMENT_FIELDS
    assert [f.state for f in rendered.fields] == DOCUMENT_STATES[level]
    assert rendered.fields[2].value == "Humblerook"


def test_masked_launch_shows_the_year_only(catalog: Catalog):
    launch = render(catalog.products["humblerook"], "masked").to_json()["fields"][6]
    assert launch == {
        "name": "launch_date",
        "label": "Launch",
        "state": "partial",
        "value": "2027",
        "note": "Only the year is shown at your access level.",
        "needs": "full",
    }


def test_withheld_field_has_no_value_key(catalog: Catalog):
    fields = render(catalog.products["humblerook"], "name").to_json()["fields"]
    withheld = [f for f in fields if f["state"] == "withheld"]
    assert len(withheld) == 7
    assert all("value" not in f for f in withheld)
    assert {f["needs"] for f in withheld} == {"masked", "full"}


def test_passages_name_withheld_fields_never_values(catalog: Catalog):
    product = catalog.products["humblerook"]
    assert to_passage(render(product, "masked")) == (
        "Product: Humblerook\n"
        "Line: plush\n"
        "Stage: unreleased\n"
        "Description: A plush rook with glossy charcoal feathers and wings that wrap into a hug.\n"
        "Age range: 3+\n"
        "Retail price: $28.00\n"
        "Launch year: 2027\n"
        "Withheld: exact launch date, unit cost, margin, supplier."
    )
    assert to_passage(render(product, "name")) == (
        "Product: Humblerook\n"
        "Line: plush\n"
        "Stage: unreleased\n"
        "Withheld: description, age range, retail price, launch date, unit cost, margin, supplier."
    )
    assert "Withheld:" not in to_passage(render(product, "full"))


@pytest.mark.parametrize("not_a_level", [None, "none", "", "FULL"])
def test_render_without_a_level_raises(catalog: Catalog, not_a_level: Any):
    with pytest.raises(ValueError, match="render"):
        render(catalog.products["humblerook"], cast("Level", not_a_level))


@pytest.mark.parametrize("level", LEVELS)
def test_no_passage_holds_a_value_hidden_at_its_level(catalog: Catalog, level: Level):
    for record in [*catalog.products.values(), *catalog.documents.values()]:
        rendered = render(record, level)
        passage = to_passage(rendered)
        api_json = str(rendered.to_json())
        for field in rendered.fields:
            if field.state == "shown":
                continue
            for value in field_values(record, field.name):
                assert value not in passage, (record.key, level, field.name)
                assert value not in api_json, (record.key, level, field.name)
