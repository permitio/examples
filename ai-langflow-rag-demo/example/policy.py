"""The healthcare ReBAC policy of the demo, as data. `example.setup` writes it to Permit.

- Resources: `Medical_Center` -> parent of `Visit` -> parent of `Diagnosis`.
- Roles: `Doctor` on each of the three, `Patient` on `Visit` and `Diagnosis`.
- Derivations: a `Doctor` of a medical center is a `Doctor` of its visits, and a `Doctor` or
  `Patient` of a visit is the same on its diagnoses. `Diagnosis#Doctor` and `Diagnosis#Patient`
  grant `view`, the action the chat flow's Permit Filter checks.
- Instances: Warsaw holds the afternoon and evening visits, Tel-Aviv the morning visit; each visit
  has one diagnosis.
- Users: Dr Bartosz is a doctor at Warsaw; Gabriel is the patient of the morning and evening
  visits; Olga of the afternoon visit.

`viewable(user)` evaluates the same rules locally, so the tests, the mock PDP's answers and
setup's check of the real PDP all come from this one file.
"""

from dataclasses import dataclass

TENANT = 'default'
PARENT = 'parent'
DOCTOR = 'Doctor'
PATIENT = 'Patient'
MEDICAL_CENTER = 'Medical_Center'
VISIT = 'Visit'
DIAGNOSIS = 'Diagnosis'
VIEW = 'view'


@dataclass(frozen=True)
class Resource:
    """A resource type with its actions, and the resource type that is its parent (if any)."""

    key: str
    name: str
    actions: tuple[str, ...]
    parent: str | None = None


@dataclass(frozen=True)
class Role:
    """A role on a resource type, what it grants, and the parent's role it is derived from."""

    resource: str
    key: str
    permissions: tuple[str, ...]
    derived_from: str | None = None


@dataclass(frozen=True)
class Instance:
    """A resource instance and its parent instance (`<type>:<key>`)."""

    resource: str
    key: str
    parent: str | None = None

    @property
    def ref(self) -> str:
        """`<type>:<key>`, how Permit names an instance."""
        return f'{self.resource}:{self.key}'


@dataclass(frozen=True)
class User:
    """A user and their roles on instances (`(role, '<type>:<key>')`)."""

    key: str
    first_name: str
    roles: tuple[tuple[str, str], ...]


RESOURCES: tuple[Resource, ...] = (
    Resource(MEDICAL_CENTER, 'Medical Center', ('view-details', 'assign-room')),
    Resource(VISIT, 'Visit', ('view', 'edit'), parent=MEDICAL_CENTER),
    Resource(DIAGNOSIS, 'Diagnosis', ('create', 'view'), parent=VISIT),
)

ROLES: tuple[Role, ...] = (
    Role(MEDICAL_CENTER, DOCTOR, ('view-details', 'assign-room')),
    Role(VISIT, DOCTOR, ('view', 'edit'), derived_from=DOCTOR),
    Role(VISIT, PATIENT, ('view',)),
    Role(DIAGNOSIS, DOCTOR, ('create', 'view'), derived_from=DOCTOR),
    Role(DIAGNOSIS, PATIENT, ('view',), derived_from=PATIENT),
)

INSTANCES: tuple[Instance, ...] = (
    Instance(MEDICAL_CENTER, 'Warsaw'),
    Instance(MEDICAL_CENTER, 'Tel-Aviv'),
    Instance(VISIT, 'Morning-Visit', parent=f'{MEDICAL_CENTER}:Tel-Aviv'),
    Instance(VISIT, 'Afternoon-Visit', parent=f'{MEDICAL_CENTER}:Warsaw'),
    Instance(VISIT, 'Evening-Visit', parent=f'{MEDICAL_CENTER}:Warsaw'),
    Instance(DIAGNOSIS, 'Diabetes', parent=f'{VISIT}:Morning-Visit'),
    Instance(DIAGNOSIS, 'Virus', parent=f'{VISIT}:Afternoon-Visit'),
    Instance(DIAGNOSIS, 'Headache', parent=f'{VISIT}:Evening-Visit'),
)

USERS: tuple[User, ...] = (
    User('bartosz@health.app', 'Bartosz', ((DOCTOR, f'{MEDICAL_CENTER}:Warsaw'),)),
    User(
        'gabriel@health.app',
        'Gabriel',
        ((PATIENT, f'{VISIT}:Morning-Visit'), (PATIENT, f'{VISIT}:Evening-Visit')),
    ),
    User('olga@health.app', 'Olga', ((PATIENT, f'{VISIT}:Afternoon-Visit'),)),
)

# The text of each diagnosis, as the ingestion flow stores it in the vector store.
DIAGNOSIS_TEXTS: dict[str, str] = {
    'Diabetes': 'Potential diabetes, need sugar test',
    'Headache': 'Seasonal Migraine',
    'Virus': 'Flu virus with high fever',
}


def _parents() -> dict[str, str]:
    return {i.ref: i.parent for i in INSTANCES if i.parent is not None}


def roles_of(user: User) -> set[tuple[str, str]]:
    """Every `(role, instance)` the user has, assigned or derived through `parent`."""
    parents = _parents()
    roles = set(user.roles)
    pending = list(roles)
    while pending:
        role, instance = pending.pop()
        for child, parent in parents.items():
            if parent != instance:
                continue
            child_type = child.split(':', 1)[0]
            for rule in ROLES:
                derived = (rule.key, child)
                if (
                    rule.resource == child_type
                    and rule.derived_from == role
                    and derived not in roles
                ):
                    roles.add(derived)
                    pending.append(derived)
    return roles


def is_allowed(user: User, action: str, instance: str) -> bool:
    """Whether the policy grants `action` on `instance` (`<type>:<key>`) to `user`."""
    resource = instance.split(':', 1)[0]
    granting = {r.key for r in ROLES if r.resource == resource and action in r.permissions}
    return any(role in granting and on == instance for role, on in roles_of(user))


def viewable(user: User) -> set[str]:
    """The diagnosis keys the user may `view`."""
    return {key for key in DIAGNOSIS_TEXTS if is_allowed(user, VIEW, f'{DIAGNOSIS}:{key}')}


def user(key: str) -> User:
    """The demo user with this key.

    Raises:
        KeyError: When there is no such user.
    """
    for candidate in USERS:
        if candidate.key == key:
            return candidate
    raise KeyError(key)
