"""The blog post's policy and users, as data. `setup_permit.py` writes them to Permit.

- `tasks` has the actions `get`, `post`, `put` and `delete` (the HTTP methods), and the attributes
  `owner` and `checked`.
- `admin` may get, post and put tasks. `user` may get them.
- Delete is attribute-based: either role may delete a task in `Owned_and_Checked_Tasks`, the tasks
  whose owner is the user and that are checked (done).
"""

from dataclasses import dataclass

from permit import (
    ActionBlockEditable,
    AttributeBlockEditable,
    AttributeType,
    ConditionSetCreate,
    ConditionSetRuleCreate,
    ConditionSetType,
    ResourceCreate,
    RoleCreate,
    UserCreate,
)

TENANT = "default"
ROLE_USER_SET_PREFIX = "__autogen_"
RESOURCE = "tasks"
OWNED_AND_CHECKED = "Owned_and_Checked_Tasks"

TASKS = ResourceCreate(
    key=RESOURCE,
    name="tasks",
    description="A to-do item",
    actions={key: ActionBlockEditable(name=key) for key in ("get", "post", "put", "delete")},
    attributes={
        "owner": AttributeBlockEditable(
            type=AttributeType.string, description="The key (email) of the user who created it"
        ),
        "checked": AttributeBlockEditable(
            type=AttributeType.bool, description="Whether the task is done"
        ),
    },
)

ROLES: tuple[RoleCreate, ...] = (
    RoleCreate(
        key="admin",
        name="admin",
        description="Gets, creates and updates tasks, and deletes their own done tasks",
        permissions=["tasks:get", "tasks:post", "tasks:put"],
    ),
    RoleCreate(
        key="user",
        name="user",
        description="Gets tasks, and deletes their own done tasks",
        permissions=["tasks:get"],
    ),
)

RESOURCE_SET = ConditionSetCreate(
    key=OWNED_AND_CHECKED,
    type=ConditionSetType.resourceset,
    resource_id=RESOURCE,
    name="Owned and Checked Tasks",
    description="Tasks the user owns and has marked as done",
    conditions={
        "allOf": [
            {
                "allOf": [
                    {"resource.owner": {"equals": {"ref": "user.key"}}},
                    {"resource.checked": {"equals": True}},
                ]
            }
        ]
    },
)


def _role_set(role_key: str) -> str:
    """The user set Permit keeps for every role: the users who have that role."""
    return f"{ROLE_USER_SET_PREFIX}{role_key}"


CONDITION_SET_RULES: tuple[ConditionSetRuleCreate, ...] = tuple(
    ConditionSetRuleCreate(
        user_set=_role_set(role.key), permission="tasks:delete", resource_set=OWNED_AND_CHECKED
    )
    for role in ROLES
)


@dataclass(frozen=True)
class DemoUser:
    """A user from the post, with their one role in the tenant."""

    user: UserCreate
    role: str

    @property
    def key(self) -> str:
        """The user's key, which is also their mock bearer token."""
        return self.user.key


ADMIN = "admin@permit-todo.app"
USER = "user@permit-todo.app"

USERS: tuple[DemoUser, ...] = (
    DemoUser(UserCreate(key=ADMIN, email=ADMIN, first_name="Admin"), "admin"),
    DemoUser(UserCreate(key=USER, email=USER, first_name="User"), "user"),
)
