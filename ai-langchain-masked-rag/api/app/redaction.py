"""What each access level shows. The only module that knows it.

The policy decides a user's level on a record; this module decides what that level looks like.
`render` gives the fields of one record at one level, and `to_passage` turns them into the text
that is embedded and given to the model. A withheld field has no value here at all, so nothing
downstream (the API answer, the index, the prompt) can show one by mistake.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal, get_args

from app.records import Document, Product, ResourceType

Level = Literal["full", "masked", "name"]
State = Literal["shown", "partial", "withheld"]

# Highest first: the order "highest wins" reads them in.
LEVELS: tuple[Level, ...] = get_args(Level)

_FULL: frozenset[Level] = frozenset({"full"})
_MASKED_UP: frozenset[Level] = frozenset({"full", "masked"})
_ALL: frozenset[Level] = frozenset(LEVELS)


@dataclass(frozen=True)
class Partial:
    """A reduced value shown at some levels, in place of the whole one."""

    levels: frozenset[Level]
    reduce: Callable[[str], str]
    passage_label: str
    note: str
    withheld_phrase: str


@dataclass(frozen=True)
class FieldRule:
    """One field: where its value comes from, its labels, and the levels that show it."""

    name: str
    label: str
    shown_at: frozenset[Level]
    passage_label: str = ""
    source: str = ""
    format: Callable[[str], str] = str
    partial: Partial | None = None

    def value_of(self, record: Product | Document) -> str:
        """The field's display value, read from the record."""
        return self.format(getattr(record, self.source or self.name))

    def in_passage(self) -> str:
        """The field's label in passage text."""
        return self.passage_label or self.label

    def needs(self) -> Level:
        """The lowest level that shows the whole value."""
        return next(level for level in reversed(LEVELS) if level in self.shown_at)


def _dollars(value: str) -> str:
    return f"${value}"


def _percent(value: str) -> str:
    return f"{value}%"


def _year(value: str) -> str:
    return value[:4]


FIELDS: dict[ResourceType, tuple[FieldRule, ...]] = {
    "product": (
        FieldRule("name", "Name", _ALL, passage_label="Product"),
        FieldRule("line", "Line", _ALL),
        FieldRule("stage", "Stage", _ALL),
        FieldRule("description", "Description", _MASKED_UP),
        FieldRule("age_range", "Age range", _MASKED_UP),
        FieldRule("retail_price", "Retail price", _MASKED_UP, format=_dollars),
        FieldRule(
            "launch_date",
            "Launch",
            _FULL,
            passage_label="Launch date",
            partial=Partial(
                levels=frozenset({"masked"}),
                reduce=_year,
                passage_label="Launch year",
                note="Only the year is shown at your access level.",
                withheld_phrase="exact launch date",
            ),
        ),
        FieldRule("unit_cost", "Unit cost", _FULL, format=_dollars),
        FieldRule("margin_pct", "Margin", _FULL, format=_percent),
        FieldRule("supplier", "Supplier", _FULL),
    ),
    "document": (
        FieldRule("title", "Title", _ALL, passage_label="Document"),
        FieldRule("type", "Type", _ALL),
        FieldRule("product", "Product", _ALL, source="product_name"),
        FieldRule("summary", "Summary", _MASKED_UP),
        FieldRule("body", "Body", _FULL),
    ),
}


@dataclass(frozen=True)
class RenderedField:
    """One field at one level. Only `shown` and `partial` fields carry a value.

    `passage_label` labels the value in passage text; `withheld_phrase` names what the passage's
    `Withheld:` line lists for this field, if anything.
    """

    name: str
    label: str
    state: State
    needs: Level
    passage_label: str
    value: str | None = None
    note: str | None = None
    withheld_phrase: str | None = None

    def to_json(self) -> dict[str, Any]:
        """The field as the API sends it. A withheld field has no `value` key."""
        out: dict[str, Any] = {"name": self.name, "label": self.label, "state": self.state}
        if self.value is not None:
            out["value"] = self.value
        if self.note is not None:
            out["note"] = self.note
        if self.state != "shown":
            out["needs"] = self.needs
        return out


@dataclass(frozen=True)
class Rendered:
    """A record at one level: its identity, which every level shows, and its fields in order."""

    type: ResourceType
    key: str
    label: str
    level: Level
    fields: tuple[RenderedField, ...]

    def to_json(self) -> dict[str, Any]:
        """The record as the API sends it."""
        return {
            "type": self.type,
            "key": self.key,
            "label": self.label,
            "level": self.level,
            "fields": [f.to_json() for f in self.fields],
        }


def _type_of(record: Product | Document) -> ResourceType:
    return "product" if isinstance(record, Product) else "document"


def render(record: Product | Document, level: Level) -> Rendered:
    """The record's fields at `level`. Raises ValueError for anything that is not a level.

    No access is not a level: a record the user may not see is never rendered.
    """
    if level not in LEVELS:
        raise ValueError(f"render() needs one of {LEVELS}, not {level!r}")
    resource_type = _type_of(record)
    fields: list[RenderedField] = []
    for rule in FIELDS[resource_type]:
        common = {"name": rule.name, "label": rule.label, "needs": rule.needs()}
        partial = rule.partial
        if level in rule.shown_at:
            value = rule.value_of(record)
            field = RenderedField(
                **common, state="shown", passage_label=rule.in_passage(), value=value
            )
        elif partial is not None and level in partial.levels:
            field = RenderedField(
                **common,
                state="partial",
                passage_label=partial.passage_label,
                value=partial.reduce(rule.value_of(record)),
                note=partial.note,
                withheld_phrase=partial.withheld_phrase,
            )
        else:
            field = RenderedField(
                **common,
                state="withheld",
                passage_label=rule.in_passage(),
                withheld_phrase=rule.in_passage().lower(),
            )
        fields.append(field)
    label = record.name if isinstance(record, Product) else record.title
    return Rendered(resource_type, record.key, label, level, tuple(fields))


def to_passage(rendered: Rendered) -> str:
    """The text that is embedded and given to the model: shown values, and withheld names.

    The last line names the withheld fields, never their values, so the model can say a value is
    not available instead of guessing one.
    """
    lines: list[str] = []
    withheld: list[str] = []
    for item in rendered.fields:
        if item.value is not None:
            lines.append(f"{item.passage_label}: {item.value}")
        if item.withheld_phrase is not None:
            withheld.append(item.withheld_phrase)
    if withheld:
        lines.append(f"Withheld: {', '.join(withheld)}.")
    return "\n".join(lines)
