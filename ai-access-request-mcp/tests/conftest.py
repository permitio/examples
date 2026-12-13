import os

# permit-mcp reads its settings when it is imported, and builds a Permit client from them.
# Placeholders: the tests replace that client and never call Permit.
for name, value in {
    "PERMIT_API_KEY": "test-key",
    "PERMIT_PDP_URL": "http://pdp.test",
    "TENANT": "default",
    "RESOURCE_KEY": "restaurants",
    "PROJECT_ID": "project",
    "ENV_ID": "environment",
    "ACCESS_ELEMENTS_CONFIG_ID": "restaurant-requests",
    "OPERATION_ELEMENTS_CONFIG_ID": "dish-requests",
}.items():
    os.environ.setdefault(name, value)
