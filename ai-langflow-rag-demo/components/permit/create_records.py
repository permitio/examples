"""Langflow component: turns `<id>:<text>` lines into records for a vector store.

The ID goes into a field of the record (`diagnosis_id` by default), which the vector store keeps
as metadata, so Permit Filter can check each search result by it later.

Langflow loads each component file on its own, so this file imports nothing from its neighbours.
"""

from lfx.custom.custom_component.component import Component
from lfx.io import MessageTextInput, Output, StrInput
from lfx.schema.data import Data


class CreateRecordsComponent(Component):
    """One record per `<id>:<text>` line: `{'text': <text>, <id field>: <id>}`."""

    display_name = 'Create Records'
    description = "Creates records from '<id>:<text>' lines, with the ID as metadata."
    icon = 'list'
    name = 'CreateRecords'

    inputs = [  # noqa: RUF012 (Langflow reads these class attributes)
        StrInput(
            name='lines',
            display_name='Lines',
            is_list=True,
            required=True,
            info="One '<id>:<text>' per line, for example 'Virus:Flu virus with high fever'.",
        ),
        MessageTextInput(
            name='id_field',
            display_name='ID Field',
            required=True,
            value='diagnosis_id',
            info='The record field the ID goes into.',
        ),
    ]
    outputs = [  # noqa: RUF012 (Langflow reads these class attributes)
        Output(display_name='Records', name='records', method='create_records'),
    ]

    def create_records(self) -> list[Data]:
        """The records, in the order of the lines. Blank lines are skipped.

        Raises:
            ValueError: When a line has no ':', an empty ID or text, or an ID seen before.
        """
        id_field = str(self.id_field).strip()
        records: list[Data] = []
        seen: set[str] = set()
        for number, line in enumerate(self.lines or [], start=1):
            if not line.strip():
                continue
            record_id, separator, text = line.partition(':')
            record_id, text = record_id.strip(), text.strip()
            if not separator or not record_id or not text:
                msg = f"Line {number} is {line!r}: write it as '<id>:<text>'."
                raise ValueError(msg)
            if record_id in seen:
                msg = f'Line {number} repeats the ID {record_id!r}: each ID must be unique.'
                raise ValueError(msg)
            seen.add(record_id)
            records.append(Data(data={'text': text, id_field: record_id}))
        self.status = records
        return records
