import pytest

from app import access
from app.records import Catalog
from tests.conftest import PERSONAS, expected_levels, permit_settings


@pytest.mark.parametrize("persona", PERSONAS)
async def test_levels_match_the_expected_matrix(catalog: Catalog, pdp_url: str, persona: str):
    permit = access.create_permit(permit_settings(pdp_url))
    records = [*catalog.products.values(), *catalog.documents.values()]
    assert await access.levels_for(permit, persona, records) == expected_levels()[persona]


@pytest.mark.parametrize(
    ("allowed", "level"),
    [
        (["name", "masked"], "masked"),
        (["masked", "full", "name"], "full"),
        (["name"], "name"),
        ([], None),
    ],
)
def test_the_highest_allowed_level_wins(allowed, level):
    assert access.highest(allowed) == level


async def test_no_records_asks_nothing(pdp_url: str):
    permit = access.create_permit(permit_settings("http://127.0.0.1:9"))
    assert await access.levels_for(permit, "callum", []) == {}
