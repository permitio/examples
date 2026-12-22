"""Permit Filter against the mock PDP over HTTP, through the real Permit SDK."""

import asyncio
import socket
from typing import Any
from unittest.mock import patch

import pytest
from lfx.schema.data import Data
from permit import Permit

from example.components import load_component_module
from tests.conftest import API_KEY

permit_filter = load_component_module('permit_filter')


def diagnosis(key: str | None, text: str = 'some text') -> Data:
    data: dict[str, Any] = {'text': text}
    if key is not None:
        data['diagnosis_id'] = key
    return Data(data=data)


ALL = [diagnosis('Diabetes'), diagnosis('Headache'), diagnosis('Virus')]


def make_filter(pdp_url: str, records: list[Data], user: str = 'bartosz@health.app', **inputs):
    component = permit_filter.PermitFilterComponent()
    component.set(
        records=records,
        user=user,
        action=inputs.get('action', 'view'),
        resource_type=inputs.get('resource_type', 'Diagnosis'),
        id_field=inputs.get('id_field', 'diagnosis_id'),
        pdp_url=pdp_url,
        api_key=inputs.get('api_key', API_KEY),
    )
    return component


def keys(records: list[Data]) -> list[str]:
    return [record.data['diagnosis_id'] for record in records]


@pytest.mark.parametrize(
    ('user', 'expected'),
    [
        ('bartosz@health.app', ['Headache', 'Virus']),
        ('gabriel@health.app', ['Diabetes', 'Headache']),
        ('olga@health.app', ['Virus']),
        ('nobody@health.app', []),
    ],
)
async def test_keeps_what_the_policy_allows_the_user(pdp_url, user, expected):
    component = make_filter(pdp_url, ALL, user=user)

    permitted = await component.filter_records()

    assert keys(permitted) == expected
    assert component.status.startswith(f'{len(expected)} of 3 records permitted for {user}')


async def test_keeps_the_records_unchanged_and_in_order(pdp_url):
    records = [diagnosis('Virus', 'Flu'), diagnosis('Diabetes'), diagnosis('Headache', 'Migraine')]

    permitted = await make_filter(pdp_url, records).filter_records()

    assert permitted == [records[0], records[2]]


async def test_checks_the_configured_action_and_resource_type(pdp_url):
    assert await make_filter(pdp_url, ALL, action='create').filter_records() == []
    assert await make_filter(pdp_url, ALL, resource_type='Visit').filter_records() == []


async def test_reads_the_id_from_the_configured_field(pdp_url):
    record = Data(data={'text': 'Flu', 'key': 'Virus'})

    assert await make_filter(pdp_url, [record], id_field='key').filter_records() == [record]


@pytest.mark.parametrize('key', [None, '', '   '])
async def test_leaves_out_a_record_without_an_id(pdp_url, key):
    component = make_filter(pdp_url, [diagnosis(key), diagnosis('Virus')])

    permitted = await component.filter_records()

    assert keys(permitted) == ['Virus']
    assert '(1 without an ID left out)' in component.status


async def test_asks_nothing_when_there_is_nothing_to_check(unused_url):
    component = make_filter(unused_url, [diagnosis(None)])

    assert await component.filter_records() == []
    assert component.status == 'Nothing to check: 1 records, 1 without an ID.'


async def test_asks_nothing_for_no_records(unused_url):
    assert await make_filter(unused_url, []).filter_records() == []


async def test_sends_one_bulk_check_with_every_record():
    calls: list[list[dict[str, Any]]] = []

    async def fake_bulk_check(permit: Permit, checks: list[dict[str, Any]]) -> list[bool]:
        calls.append(checks)
        return [True] * len(checks)

    with patch.object(Permit, 'bulk_check', fake_bulk_check):
        await make_filter('http://pdp:7000', ALL).filter_records()

    assert calls == [
        [
            {
                'user': 'bartosz@health.app',
                'action': 'view',
                'resource': {'type': 'Diagnosis', 'key': key},
            }
            for key in ('Diabetes', 'Headache', 'Virus')
        ]
    ]


async def test_wrong_api_key_is_an_error_naming_the_pdp(pdp_url):
    component = make_filter(pdp_url, ALL, api_key='wrong-key')

    with pytest.raises(ValueError, match=f'The Permit PDP at {pdp_url} did not answer'):
        await component.filter_records()


async def test_unreachable_pdp_is_an_error_naming_the_pdp(unused_url):
    with pytest.raises(ValueError, match=f'The Permit PDP at {unused_url} did not answer'):
        await make_filter(unused_url, ALL).filter_records()


async def test_pdp_that_never_answers_is_an_error_within_the_timeout(monkeypatch):
    monkeypatch.setattr(permit_filter, 'PDP_TIMEOUT_SECONDS', 1)
    # It accepts connections and nothing reads them.
    with socket.create_server(('127.0.0.1', 0)) as hung_pdp:
        url = f'http://127.0.0.1:{hung_pdp.getsockname()[1]}'
        with pytest.raises(ValueError, match=f'The Permit PDP at {url} did not answer'):
            async with asyncio.timeout(10):
                await make_filter(url, ALL).filter_records()
