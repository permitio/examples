"""The catalog: products, documents, personas and the seed's role assignments, from `data/`."""

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

DATA_DIR = Path(__file__).resolve().parents[2] / "data"

ResourceType = Literal["product", "document"]


@dataclass(frozen=True)
class Product:
    """A toy. `unit_cost`, `margin_pct`, `supplier` and the exact `launch_date` are confidential."""

    key: str
    name: str
    line: str
    stage: str
    description: str
    age_range: str
    retail_price: str
    launch_date: str
    unit_cost: str
    margin_pct: str
    supplier: str


@dataclass(frozen=True)
class Document:
    """A document about one product (`product` is that product's key)."""

    key: str
    title: str
    type: str
    product: str
    product_name: str
    summary: str
    body: str


@dataclass(frozen=True)
class Persona:
    """A demo user and the attributes the policy reads."""

    key: str
    name: str
    job: str
    attributes: dict[str, Any]


@dataclass(frozen=True)
class Assignment:
    """A role on one resource instance, written by the seed (`resource` is `type:key`)."""

    user: str
    role: str
    resource: str


@dataclass(frozen=True)
class Catalog:
    """Every record, keyed by its key, in the order of the data files."""

    products: dict[str, Product]
    documents: dict[str, Document]
    personas: dict[str, Persona]
    assignments: tuple[Assignment, ...]

    def product_of(self, document: Document) -> Product:
        """The product a document is about."""
        return self.products[document.product]

    def documents_of(self, product: Product) -> list[Document]:
        """The documents about a product."""
        return [doc for doc in self.documents.values() if doc.product == product.key]


def _read(data_dir: Path, name: str) -> list[dict[str, Any]]:
    return json.loads((data_dir / f"{name}.json").read_text())


def load_catalog(data_dir: Path = DATA_DIR) -> Catalog:
    """Reads the four data files. Raises if a key repeats or a document's product is unknown."""
    products = [Product(**row) for row in _read(data_dir, "products")]
    names = {p.key: p.name for p in products}
    documents: list[Document] = []
    for row in _read(data_dir, "documents"):
        if row["product"] not in names:
            raise ValueError(f"Document {row['key']} names unknown product {row['product']}")
        documents.append(Document(**row, product_name=names[row["product"]]))
    personas = [Persona(**row) for row in _read(data_dir, "personas")]
    assignments = tuple(Assignment(**row) for row in _read(data_dir, "assignments"))
    keys = [p.key for p in products] + [d.key for d in documents]
    repeated = sorted({key for key in keys if keys.count(key) > 1})
    if repeated:
        raise ValueError(f"Record keys must be unique across data/*.json; repeated: {repeated}")
    return Catalog(
        products={p.key: p for p in products},
        documents={d.key: d for d in documents},
        personas={p.key: p for p in personas},
        assignments=assignments,
    )
