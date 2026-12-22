"""The demo's MCP server: the Access Request MCP server's tools, plus list_dishes and order_dish.

The app starts one per chat connection, over stdio, with the settings in its environment. One of
them, PERMIT_MCP_USER, is the user who signed in: every tool acts as that user, and no tool takes
a user as an argument.
"""

from pathlib import Path
from typing import Any

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from permit import Permit, PermitError
from permit.api.models import RoleAssignmentRemove
from permit.exceptions import PermitNotFoundError
from permit_mcp import ConfigError, Settings, create_server

from app import db
from app.catalog import APPROVED_ROLE, MAX_CHILD_PRICE, RESOURCE
from app.config import get_settings

# How long a check may take. The SDK's default is 300 seconds, a long wait on a hung PDP.
PDP_TIMEOUT_SECONDS = 5


def build_server(permit: Permit, db_path: Path, settings: Settings) -> MCPServer[Any]:
    """The MCP server with permit-mcp's tools and the two food-ordering tools.

    Args:
        permit: The Permit client the two food-ordering tools use.
        db_path: The app's SQLite database.
        settings: permit-mcp's settings. Every tool acts as their `user`.

    Raises:
        ConfigError: The settings name no user.
    """
    user_id = settings.user
    if user_id is None:
        raise ConfigError("Set PERMIT_MCP_USER to the key of the signed-in user.")
    mcp = create_server(settings)

    async def permitted(action: str, instance: str) -> bool:
        try:
            return await permit.check(user_id, action, instance)
        except (PermitError, TimeoutError) as error:
            # The model sees the text of a ToolError only, not that of any other exception.
            raise ToolError("Permit did not answer, so nothing was done. Try again.") from error

    @mcp.tool()
    async def list_dishes(restaurant_id: str) -> list[dict[str, str | float]]:
        """Lists the dishes of a restaurant and their prices in dollars.

        The dishes are listed only when the user may read the restaurant; otherwise the user
        needs to send an access request first.

        Args:
            restaurant_id: The key of the restaurant, from list_resource_instances.
        """
        if not await permitted("read", f"{RESOURCE}:{restaurant_id}"):
            raise ToolError(
                "Access denied. You are not permitted to view dishes from this restaurant."
            )
        return [
            {"name": name, "price": price} for name, price in db.list_dishes(db_path, restaurant_id)
        ]

    @mcp.tool()
    async def order_dish(restaurant_id: str, dish_name: str) -> str:
        """Orders a dish from a restaurant.

        A child may order a dish that costs more than $10 only with an approved operation
        approval, which covers one order.

        Args:
            restaurant_id: The key of the restaurant, from list_resource_instances.
            dish_name: The name of the dish.
        """
        instance = f"{RESOURCE}:{restaurant_id}"
        if not await permitted("read", instance):
            raise ToolError("Access denied. You are not permitted to order from this restaurant.")
        dish = db.find_dish(db_path, restaurant_id, dish_name)
        if dish is None:
            raise ToolError(f"There is no dish called '{dish_name}' at this restaurant.")
        name, price = dish
        user = db.get_user(db_path, user_id)
        if user is None:
            raise ToolError(f"There is no user '{user_id}'.")

        if user.role == "child" and price > MAX_CHILD_PRICE:
            if not await permitted("operate", instance):
                raise ToolError(
                    f"{name} costs ${price:.2f}, and you can only order dishes up to "
                    f"${MAX_CHILD_PRICE:.2f}. To order it, request an approval."
                )
            # One approval, one order. The PDP can still allow `operate` for a few seconds after
            # the approval was used; the API knows it is gone.
            try:
                await permit.api.users.unassign_role(
                    RoleAssignmentRemove(
                        user=user_id,
                        role=APPROVED_ROLE,
                        resource_instance=instance,
                        tenant=settings.tenant,
                    )
                )
            except PermitNotFoundError as error:
                raise ToolError(
                    f"Your approval for {name} was already used for an earlier order. "
                    "To order it again, request a new approval."
                ) from error
        return f"Order placed: {name} (${price:.2f})."

    return mcp


def create_permit(settings: Settings) -> Permit:
    """The Permit client for the environment and the PDP in the settings."""
    return Permit(
        pdp=settings.pdp_url,
        token=settings.api_key,
        api_url=settings.api_url,
        pdp_timeout=PDP_TIMEOUT_SECONDS,
    )


def main() -> None:
    """Serves the tools over stdio."""
    settings = Settings.from_env()
    build_server(create_permit(settings), get_settings().db_path, settings).run(transport="stdio")


if __name__ == "__main__":
    main()
