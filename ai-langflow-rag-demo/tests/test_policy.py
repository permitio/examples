import pytest

from e2e.mock_pdp import load_allowed
from example import policy


@pytest.mark.parametrize(
    ('user', 'diagnoses'),
    [
        # A doctor at Warsaw: the diagnoses of Warsaw's afternoon and evening visits.
        ('bartosz@health.app', {'Virus', 'Headache'}),
        # A patient of the morning and evening visits.
        ('gabriel@health.app', {'Diabetes', 'Headache'}),
        ('olga@health.app', {'Virus'}),
    ],
)
def test_each_user_views_the_diagnoses_their_relations_lead_to(user, diagnoses):
    assert policy.viewable(policy.user(user)) == diagnoses


def test_a_doctor_derives_the_doctor_role_down_the_parent_chain():
    bartosz = policy.user('bartosz@health.app')

    assert policy.is_allowed(bartosz, 'edit', 'Visit:Afternoon-Visit')
    assert policy.is_allowed(bartosz, 'create', 'Diagnosis:Virus')
    assert not policy.is_allowed(bartosz, 'edit', 'Visit:Morning-Visit')


def test_a_patient_only_views():
    gabriel = policy.user('gabriel@health.app')

    assert policy.is_allowed(gabriel, 'view', 'Visit:Morning-Visit')
    assert not policy.is_allowed(gabriel, 'edit', 'Visit:Morning-Visit')
    assert not policy.is_allowed(gabriel, 'create', 'Diagnosis:Diabetes')


def test_every_parent_is_an_instance_of_the_parent_resource_type():
    refs = {instance.ref for instance in policy.INSTANCES}
    parent_types = {r.key: r.parent for r in policy.RESOURCES}
    for instance in policy.INSTANCES:
        if instance.parent is None:
            assert parent_types[instance.resource] is None
            continue
        assert instance.parent in refs
        assert instance.parent.split(':')[0] == parent_types[instance.resource]


def test_every_role_assignment_names_a_role_and_an_instance():
    refs = {instance.ref for instance in policy.INSTANCES}
    roles = {(role.resource, role.key) for role in policy.ROLES}
    for user in policy.USERS:
        for role, instance in user.roles:
            assert instance in refs
            assert (instance.split(':')[0], role) in roles


def test_every_diagnosis_has_an_instance_and_a_text():
    instances = {i.key for i in policy.INSTANCES if i.resource == policy.DIAGNOSIS}

    assert instances == set(policy.DIAGNOSIS_TEXTS)


def test_the_mock_pdp_answers_as_the_policy_says():
    expected = {
        user.key: frozenset(f'view Diagnosis:{key}' for key in policy.viewable(user))
        for user in policy.USERS
    }

    assert load_allowed() == expected


def test_an_unknown_user_is_a_key_error():
    with pytest.raises(KeyError):
        policy.user('nobody@health.app')
