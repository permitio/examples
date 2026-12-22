"""Langflow component: keeps only the records a user may see, as the Permit PDP decides.

It sits between the vector search and the prompt: every retrieved record is checked with one
`permit.bulk_check()` call, and only the allowed ones reach the language model.

Langflow loads each component file on its own, so this file imports nothing from its neighbours.
"""

import os

from lfx.custom.custom_component.component import Component
from lfx.io import JSONInput, MessageTextInput, Output, SecretStrInput
from lfx.schema.data import Data
from permit import Permit, PermitConnectionError
from permit.enforcement.enforcer import CheckQuery

DEFAULT_PDP_URL = os.environ.get('PERMIT_PDP_URL', 'http://localhost:7766')
# How long a check may take. The SDK's default is 300 seconds, a long wait on a hung PDP.
PDP_TIMEOUT_SECONDS = 5


class PermitFilterComponent(Component):
    """Filters records with Permit: `<user>` may `<action>` on `<resource type>:<record ID>`."""

    display_name = 'Permit Filter'
    description = 'Keeps only the records the user may access, checked with the Permit PDP.'
    icon = 'filter'
    name = 'PermitFilter'

    inputs = [  # noqa: RUF012 (Langflow reads these class attributes)
        JSONInput(
            name='records',
            display_name='Records',
            is_list=True,
            required=True,
            info='The records to filter, for example the search results of a vector store.',
        ),
        MessageTextInput(
            name='user',
            display_name='User',
            required=True,
            info='The key of the user in Permit, for example bartosz@health.app.',
        ),
        MessageTextInput(
            name='action',
            display_name='Action',
            required=True,
            value='view',
            info='The action the user needs on each record.',
        ),
        MessageTextInput(
            name='resource_type',
            display_name='Resource Type',
            required=True,
            value='Diagnosis',
            info='The Permit resource type of the records.',
        ),
        MessageTextInput(
            name='id_field',
            display_name='Record ID Field',
            required=True,
            value='diagnosis_id',
            info="The record field that holds the key of the record's resource instance.",
        ),
        MessageTextInput(
            name='pdp_url',
            display_name='PDP URL',
            required=True,
            value=DEFAULT_PDP_URL,
            info='URL of the Permit policy decision point (PDP).',
        ),
        SecretStrInput(
            name='api_key',
            display_name='API Key',
            required=True,
            value='PERMIT_API_KEY',
            info='The API key of the Permit environment the PDP is connected to.',
        ),
    ]
    outputs = [  # noqa: RUF012 (Langflow reads these class attributes)
        Output(display_name='Permitted Records', name='permitted', method='filter_records'),
    ]

    def _record_key(self, record: Data) -> str | None:
        value = record.data.get(str(self.id_field))
        if value is None or not str(value).strip():
            return None
        return str(value).strip()

    async def filter_records(self) -> list[Data]:
        """The records the user may access, in their original order.

        A record without a value in the ID field cannot be checked, so it is left out.

        Raises:
            ValueError: When the PDP cannot be reached or rejects the request.
        """
        records: list[Data] = [r for r in (self.records or []) if isinstance(r, Data)]
        keyed = [(record, key) for record in records if (key := self._record_key(record))]
        unkeyed = len(records) - len(keyed)
        if not keyed:
            self.status = f'Nothing to check: {len(records)} records, {unkeyed} without an ID.'
            return []

        checks: list[CheckQuery] = [
            {
                'user': str(self.user),
                'action': str(self.action),
                'resource': {'type': str(self.resource_type), 'key': key},
            }
            for _, key in keyed
        ]
        permit = Permit(token=self.api_key, pdp=str(self.pdp_url), pdp_timeout=PDP_TIMEOUT_SECONDS)
        try:
            decisions = await permit.bulk_check(checks)
        except PermitConnectionError as e:
            msg = f'The Permit PDP at {self.pdp_url} did not answer the check: {e}'
            raise ValueError(msg) from e

        permitted = [
            record for (record, _), allowed in zip(keyed, decisions, strict=True) if allowed
        ]
        self.status = f'{len(permitted)} of {len(records)} records permitted for {self.user}' + (
            f' ({unkeyed} without an ID left out)' if unkeyed else ''
        )
        return permitted
