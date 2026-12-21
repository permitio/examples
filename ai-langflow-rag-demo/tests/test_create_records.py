import pytest

from example.components import load_component_module

create_records = load_component_module('create_records')


def run(lines: list[str], id_field: str = 'diagnosis_id'):
    component = create_records.CreateRecordsComponent()
    component.set(lines=lines, id_field=id_field)
    return component.create_records()


def test_one_record_per_line_with_the_id_as_a_field():
    records = run(['Virus:Flu virus with high fever', ' Headache : Seasonal Migraine '])

    assert [record.data for record in records] == [
        {'text': 'Flu virus with high fever', 'diagnosis_id': 'Virus'},
        {'text': 'Seasonal Migraine', 'diagnosis_id': 'Headache'},
    ]


def test_text_keeps_its_own_colons():
    (record,) = run(['Virus:Fever: high'])

    assert record.data == {'text': 'Fever: high', 'diagnosis_id': 'Virus'}


def test_the_id_goes_into_the_configured_field():
    (record,) = run(['v-1:Flu'], id_field='visit_id')

    assert record.data == {'text': 'Flu', 'visit_id': 'v-1'}


def test_blank_lines_are_skipped():
    assert [r.data['diagnosis_id'] for r in run(['', 'Virus:Flu', '   '])] == ['Virus']


def test_no_lines_make_no_records():
    assert run([]) == []


@pytest.mark.parametrize('line', ['Flu virus', ':Flu virus', 'Virus:', 'Virus:   '])
def test_a_line_without_id_or_text_is_an_error_naming_it(line):
    with pytest.raises(ValueError, match=f"Line 2 is {line!r}: write it as '<id>:<text>'"):
        run(['Headache:Migraine', line])


def test_a_repeated_id_is_an_error():
    with pytest.raises(ValueError, match="Line 2 repeats the ID 'Virus'"):
        run(['Virus:Flu', 'Virus:Cold'])
