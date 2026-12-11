"""The example's policy and demo users, as data. `example/config.py` writes them to Permit.

Attributes decide advice, confidential documents and disclaimers; roles decide the portfolio:

- AI-generated advice: only users who opted in (`opted_in_users` on `finance_advice`).
  Everyone with a role may receive general information (`general_information`).
- Documents: confidential ones only for high clearance (`high_clearance_users` on
  `confidential_docs`); everyone with a role may read the rest (`non_confidential_docs`).
- Portfolio: `premium_user` may read, analyze and update it; `restricted_user` may only read it.
- Responses: an answer that contains advice requires the disclaimer (`advice_responses`).

No role is granted `receive` or `read` on a whole resource type: such a grant would allow every
check on that type and the attribute rules would decide nothing.
"""

from dataclasses import dataclass

from permit import (
    ActionBlockEditable,
    AttributeBlockEditable,
    AttributeType,
    ConditionSetCreate,
    ConditionSetRuleCreate,
    ConditionSetType,
    ResourceAttributeCreate,
    ResourceCreate,
    RoleCreate,
    UserCreate,
)

TENANT = 'default'
ROLE_USER_SET_PREFIX = '__autogen_'


def _actions(*keys: str) -> dict[str, ActionBlockEditable]:
    return {key: ActionBlockEditable(name=key) for key in keys}


def _attribute(kind: AttributeType, description: str) -> AttributeBlockEditable:
    return AttributeBlockEditable(type=kind, description=description)


RESOURCES: tuple[ResourceCreate, ...] = (
    ResourceCreate(
        key='financial_advice',
        name='Financial Advice',
        description='An answer the agent gives to a question',
        actions=_actions('receive'),
        attributes={
            'is_ai_generated': _attribute(
                AttributeType.bool, 'Whether the question asks for AI-generated advice'
            ),
        },
    ),
    ResourceCreate(
        key='financial_document',
        name='Financial Document',
        description='A document in the knowledge base',
        actions=_actions('read'),
        attributes={
            'doc_type': _attribute(AttributeType.string, 'investment, tax or retirement'),
            'classification': _attribute(
                AttributeType.string, 'public, restricted or confidential'
            ),
        },
    ),
    ResourceCreate(
        key='portfolio',
        name='Investment Portfolio',
        description="A user's investment portfolio",
        actions=_actions('read', 'analyze', 'update'),
    ),
    ResourceCreate(
        key='financial_response',
        name='Financial Response',
        description="The agent's answer, before the user sees it",
        actions=_actions('requires_disclaimer'),
        attributes={
            'contains_advice': _attribute(
                AttributeType.bool, 'Whether the answer contains financial advice'
            ),
        },
    ),
)

USER_ATTRIBUTES: tuple[ResourceAttributeCreate, ...] = (
    ResourceAttributeCreate(
        key='clearance_level',
        type=AttributeType.string,
        description="The user's clearance: low or high",
    ),
    ResourceAttributeCreate(
        key='ai_advice_opted_in',
        type=AttributeType.bool,
        description='Whether the user accepted AI-generated financial advice',
    ),
)

ROLES: tuple[RoleCreate, ...] = (
    RoleCreate(
        key='premium_user',
        name='Premium user',
        description='Reads, analyzes and updates the portfolio',
        permissions=['portfolio:read', 'portfolio:analyze', 'portfolio:update'],
    ),
    RoleCreate(
        key='restricted_user',
        name='Restricted user',
        description='Only reads the portfolio',
        permissions=['portfolio:read'],
    ),
)

USER_SETS: tuple[ConditionSetCreate, ...] = (
    ConditionSetCreate(
        key='opted_in_users',
        type=ConditionSetType.userset,
        name='AI advice opted-in users',
        description='Users who accepted AI-generated advice',
        conditions={'allOf': [{'user.ai_advice_opted_in': {'equals': True}}]},
    ),
    ConditionSetCreate(
        key='high_clearance_users',
        type=ConditionSetType.userset,
        name='High clearance users',
        description='Users who may read confidential documents',
        conditions={'allOf': [{'user.clearance_level': {'equals': 'high'}}]},
    ),
)

RESOURCE_SETS: tuple[ConditionSetCreate, ...] = (
    ConditionSetCreate(
        key='finance_advice',
        type=ConditionSetType.resourceset,
        resource_id='financial_advice',
        name='AI-generated advice',
        description='Answers to questions that ask for advice',
        conditions={'allOf': [{'resource.is_ai_generated': {'equals': True}}]},
    ),
    ConditionSetCreate(
        key='general_information',
        type=ConditionSetType.resourceset,
        resource_id='financial_advice',
        name='General information',
        description='Answers to questions that ask for information, not advice',
        conditions={'allOf': [{'resource.is_ai_generated': {'equals': False}}]},
    ),
    ConditionSetCreate(
        key='confidential_docs',
        type=ConditionSetType.resourceset,
        resource_id='financial_document',
        name='Confidential documents',
        description='Documents classified confidential',
        conditions={'allOf': [{'resource.classification': {'equals': 'confidential'}}]},
    ),
    ConditionSetCreate(
        key='non_confidential_docs',
        type=ConditionSetType.resourceset,
        resource_id='financial_document',
        name='Non-confidential documents',
        description='Public and restricted documents',
        conditions={'allOf': [{'resource.classification': {'not-equals': 'confidential'}}]},
    ),
    ConditionSetCreate(
        key='advice_responses',
        type=ConditionSetType.resourceset,
        resource_id='financial_response',
        name='Responses with advice',
        description='Answers that contain financial advice',
        conditions={'allOf': [{'resource.contains_advice': {'equals': True}}]},
    ),
)


def _role_set(role_key: str) -> str:
    """The user set Permit keeps for every role: the users who have that role."""
    return f'{ROLE_USER_SET_PREFIX}{role_key}'


def _for_every_role(permission: str, resource_set: str) -> list[ConditionSetRuleCreate]:
    return [
        ConditionSetRuleCreate(
            user_set=_role_set(role.key), permission=permission, resource_set=resource_set
        )
        for role in ROLES
    ]


CONDITION_SET_RULES: tuple[ConditionSetRuleCreate, ...] = (
    ConditionSetRuleCreate(
        user_set='opted_in_users',
        permission='financial_advice:receive',
        resource_set='finance_advice',
    ),
    ConditionSetRuleCreate(
        user_set='high_clearance_users',
        permission='financial_document:read',
        resource_set='confidential_docs',
    ),
    *_for_every_role('financial_advice:receive', 'general_information'),
    *_for_every_role('financial_document:read', 'non_confidential_docs'),
    *_for_every_role('financial_response:requires_disclaimer', 'advice_responses'),
)


@dataclass(frozen=True)
class DemoUser:
    """A demo user: who it is in Permit, and the one role it has in the default tenant."""

    user: UserCreate
    role: str

    @property
    def key(self) -> str:
        """The user's key in Permit."""
        return self.user.key


def _user(key: str, *, first_name: str, clearance: str, opted_in: bool) -> UserCreate:
    return UserCreate(
        key=key,
        email=key,
        first_name=first_name,
        last_name='Example',
        attributes={'clearance_level': clearance, 'ai_advice_opted_in': opted_in},
    )


USERS: tuple[DemoUser, ...] = (
    DemoUser(
        _user('user@example.com', first_name='Pat', clearance='high', opted_in=True), 'premium_user'
    ),
    DemoUser(
        _user('cautious@example.com', first_name='Casey', clearance='low', opted_in=False),
        'premium_user',
    ),
    DemoUser(
        _user('restricted@example.com', first_name='Robin', clearance='low', opted_in=False),
        'restricted_user',
    ),
)
