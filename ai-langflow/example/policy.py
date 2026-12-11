"""The policy and the test users from the Langflow tutorial, as data. `example.setup` writes them.

- Resources: `flight` (search, info, viewprice, viewavailability) and `booking` (create, modify,
  cancel, view), each with the `type` and `sensitivity` attributes.
- User attributes: `verified`, `membership_tier` (array) and `region`.
- ABAC user sets: `membership_tier_access` (verified users), `regional_restrictions` (domestic
  users) and `sensitive_data_access` (premium members), each granted the actions in `GRANTS`.
- `user-001` (premium, domestic, verified) is in the first two sets; `user-002` (basic,
  international, unverified) is in none, so the PDP denies every check for it.
"""

from permit import (
    ActionBlockEditable,
    AttributeBlockEditable,
    AttributeType,
    ConditionSetCreate,
    ConditionSetRuleCreate,
    ConditionSetType,
    ResourceAttributeCreate,
    ResourceCreate,
    UserCreate,
)

TENANT = 'default'


def _resource(key: str, actions: dict[str, str]) -> ResourceCreate:
    return ResourceCreate(
        key=key,
        name=key,
        actions={action: ActionBlockEditable(description=text) for action, text in actions.items()},
        attributes={
            'type': AttributeBlockEditable(
                type=AttributeType.string, description=f'The {key} operation type'
            ),
            'sensitivity': AttributeBlockEditable(
                type=AttributeType.string, description='public, protected or private'
            ),
        },
    )


RESOURCES: tuple[ResourceCreate, ...] = (
    _resource(
        'flight',
        {
            'search': 'Search for available flights',
            'info': 'Read flight details and policy information',
            'viewprice': 'Read pricing information',
            'viewavailability': 'Read seat availability',
        },
    ),
    _resource(
        'booking',
        {
            'create': 'Create a booking',
            'modify': 'Change an existing booking',
            'cancel': 'Cancel a booking',
            'view': 'Read booking details',
        },
    ),
)

USER_ATTRIBUTES: tuple[ResourceAttributeCreate, ...] = (
    ResourceAttributeCreate(
        key='verified', type=AttributeType.bool, description="The user's identity is confirmed"
    ),
    ResourceAttributeCreate(
        key='membership_tier', type=AttributeType.array, description='For example ["premium"]'
    ),
    ResourceAttributeCreate(
        key='region', type=AttributeType.string, description='domestic or international'
    ),
)

USER_SETS: tuple[ConditionSetCreate, ...] = (
    ConditionSetCreate(
        key='membership_tier_access',
        name='membership tier access',
        type=ConditionSetType.userset,
        conditions={'allOf': [{'user.verified': {'equals': True}}]},
    ),
    ConditionSetCreate(
        key='regional_restrictions',
        name='regional restrictions',
        type=ConditionSetType.userset,
        conditions={'allOf': [{'user.region': {'equals': 'domestic'}}]},
    ),
    # membership_tier is an array, so the condition is array_contains: `equals` would compare the
    # whole array with a string and never match.
    ConditionSetCreate(
        key='sensitive_data_access',
        name='sensitive data access',
        type=ConditionSetType.userset,
        conditions={'allOf': [{'user.membership_tier': {'array_contains': 'premium'}}]},
    ),
)

# The Policy Editor grid of the tutorial: user set -> the actions it is granted.
GRANTS: dict[str, tuple[str, ...]] = {
    'membership_tier_access': (
        'booking:create',
        'booking:modify',
        'booking:cancel',
        'booking:view',
        'flight:viewavailability',
        'flight:viewprice',
    ),
    'regional_restrictions': ('booking:create', 'flight:search', 'flight:info'),
    'sensitive_data_access': ('booking:create', 'booking:modify', 'flight:viewprice'),
}

CONDITION_SET_RULES: tuple[ConditionSetRuleCreate, ...] = tuple(
    ConditionSetRuleCreate(
        user_set=user_set, permission=permission, resource_set=permission.split(':')[0]
    )
    for user_set, permissions in GRANTS.items()
    for permission in permissions
)

USERS: tuple[UserCreate, ...] = (
    UserCreate(
        key='user-001',
        attributes={'membership_tier': ['premium'], 'region': 'domestic', 'verified': True},
    ),
    UserCreate(
        key='user-002',
        attributes={'membership_tier': ['basic'], 'region': 'international', 'verified': False},
    ),
)
