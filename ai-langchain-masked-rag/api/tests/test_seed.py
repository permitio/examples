import json
import re
from pathlib import Path

import pytest

from app.records import Catalog, load_catalog
from tests.conftest import PERSONAS, expected_levels

CONFIDENTIAL = ("unit_cost", "margin_pct", "supplier", "launch_date")


def test_keys_are_unique_across_types(catalog: Catalog):
    keys = [*catalog.products, *catalog.documents]
    assert len(keys) == len(set(keys)) == 17


@pytest.mark.parametrize("name", ["unit_cost", "margin_pct", "retail_price", "launch_date"])
def test_product_values_are_unique(catalog: Catalog, name: str):
    values = [getattr(p, name) for p in catalog.products.values()]
    assert len(values) == len(set(values))


def test_no_description_or_summary_holds_a_confidential_value(catalog: Catalog):
    confidential = {getattr(p, n) for p in catalog.products.values() for n in CONFIDENTIAL}
    texts = [p.description for p in catalog.products.values()]
    texts += [d.summary for d in catalog.documents.values()]
    for text in texts:
        assert not any(value in text for value in confidential), text
        assert not re.search(r"\$\d|\d%|\d{4}-\d{2}-\d{2}", text), text


@pytest.mark.parametrize("persona", PERSONAS)
def test_documents_read_in_full_hold_no_product_value_hidden_from_the_reader(
    catalog: Catalog, persona: str
):
    levels = expected_levels()[persona]
    for document in catalog.documents.values():
        if levels[document.key] != "full":
            continue
        for product in catalog.products.values():
            if levels[product.key] == "full":
                continue
            for name in CONFIDENTIAL:
                assert getattr(product, name) not in document.body, (persona, document.key, name)


def test_unknown_product_of_a_document_fails_loading(tmp_path: Path):
    data = Path(__file__).resolve().parents[2] / "data"
    for name in ("products", "personas", "assignments"):
        (tmp_path / f"{name}.json").write_text((data / f"{name}.json").read_text())
    documents = json.loads((data / "documents.json").read_text())
    documents[0]["product"] = "no-such-product"
    (tmp_path / "documents.json").write_text(json.dumps(documents))
    with pytest.raises(ValueError, match="no-such-product"):
        load_catalog(tmp_path)


def test_repeated_key_fails_loading(tmp_path: Path):
    data = Path(__file__).resolve().parents[2] / "data"
    for name in ("documents", "personas", "assignments"):
        (tmp_path / f"{name}.json").write_text((data / f"{name}.json").read_text())
    products = json.loads((data / "products.json").read_text())
    products.append(dict(products[0]))
    (tmp_path / "products.json").write_text(json.dumps(products))
    with pytest.raises(ValueError, match="nettlekin-hedgehog"):
        load_catalog(tmp_path)
