"""The demo's MCP server: the Access Request MCP server's tools, plus list_dishes and order_dish.

The app starts one per chat connection, over stdio, with the settings in its environment. The
Access Request MCP server (permit-mcp) reads PROJECT_ID, ENV_ID, TENANT, RESOURCE_KEY and the
Elements config IDs from the environment when it is imported, so the app sets those too.
"""

from collections.abc import Callable
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import permit_mcp.server as permit_mcp_server
from mcp.server.fastmcp import FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.types import AnyFunction
from permit import Permit
from permit.api.models import RoleAssignmentRemove
from permit.exceptions import PermitNotFoundError
from permit_mcp.server import PermitServer

from app import db
from app.catalog import APPROVED_ROLE, MAX_CHILD_PRICE, RESOURCE
from app.config import get_settings
from app.permit_api import DEFAULT_API_URL, client_factory


class TextResultsFastMCP(FastMCP):
    """FastMCP that registers tools without an output schema, so results go out as text.

    permit-mcp's list tools are typed `List[Dict]` but put the Permit SDK's pydantic v1 models in
    the dicts. With an output schema FastMCP (since mcp 1.10) fails to serialize them ("Unable to
    serialize unknown type"); as text it falls back to str().
    """

    def tool(self, *args: Any, **kwargs: Any) -> Callable[[AnyFunction], AnyFunction]:  # noqa: ANN401
        """FastMCP.tool, with structured output off unless asked for."""
        kwargs.setdefault("structured_output", False)
        return super().tool(*args, **kwargs)


def build_server(permit: Permit, db_path: Path, tenant: str) -> FastMCP:
    """The MCP server with permit-mcp's tools and the two food-ordering tools.

    Args:
        permit: The Permit client the tools check permissions with and that permit-mcp uses.
        db_path: The app's SQLite database.
        tenant: The Permit tenant of the restaurants.
    """
    mcp = TextResultsFastMCP("family_food_ordering_system")
    access_request_server = PermitServer(mcp)
    # permit-mcp builds its own client without an API URL; its tools read this attribute.
    access_request_server.permit = permit

    @mcp.tool()
    async def list_dishes(user_id: str, restaurant_id: str) -> list[dict[str, str | float]]:
        """Lists the dishes of a restaurant and their prices in dollars.

        The dishes are listed only when the user may read the restaurant; otherwise the user
        needs to send an access request first.

        Args:
            user_id: The key of the user.
            restaurant_id: The key of the restaurant, from list_resource_instances.
        """
        if not await permit.check(user_id, "read", f"{RESOURCE}:{restaurant_id}"):
            raise ToolError(
                "Access denied. You are not permitted to view dishes from this restaurant."
            )
        return [
            {"name": name, "price": price} for name, price in db.list_dishes(db_path, restaurant_id)
        ]

    @mcp.tool()
    async def order_dish(user_id: str, restaurant_id: str, dish_name: str) -> str:
        """Orders a dish from a restaurant.

        A child may order a dish that costs more than $10 only with an approved operation
        approval, which covers one order.

        Args:
            user_id: The key of the user who orders.
            restaurant_id: The key of the restaurant, from list_resource_instances.
            dish_name: The name of the dish.
        """
        instance = f"{RESOURCE}:{restaurant_id}"
        if not await permit.check(user_id, "read", instance):
            raise ToolError("Access denied. You are not permitted to order from this restaurant.")
        dish = db.find_dish(db_path, restaurant_id, dish_name)
        if dish is None:
            raise ToolError(f"There is no dish called '{dish_name}' at this restaurant.")
        name, price = dish
        user = db.get_user(db_path, user_id)
        if user is None:
            raise ToolError(f"There is no user '{user_id}'.")

        if user.role == "child" and price > MAX_CHILD_PRICE:
            if not await permit.check(user_id, "operate", instance):
                raise ToolError(
                    f"{name} costs ${price:.2f}, and you can only order dishes up to "
                    f"${MAX_CHILD_PRICE:.2f}. To order it, request an approval."
                )
            # One approval, one order. The PDP can still allow `operate` for a few seconds after
            # the approval was used; the API knows it is gone.
            try:
                await permit.api.users.unassign_role(
                    RoleAssignmentRemove(
                        user=user_id, role=APPROVED_ROLE, resource_instance=instance, tenant=tenant
                    )
                )
            except PermitNotFoundError as error:
                raise ToolError(
                    f"Your approval for {name} was already used for an earlier order. "
                    "To order it again, request a new approval."
                ) from error
        return f"Order placed: {name} (${price:.2f})."

    return mcp


def main() -> None:
    """Serves the tools over stdio."""
    settings = get_settings()
    if settings.permit_api_url.rstrip("/") != DEFAULT_API_URL:
        permit_mcp_server.httpx = SimpleNamespace(  # ty: ignore[invalid-assignment]
            AsyncClient=client_factory(settings.permit_api_url)
        )
    permit = Permit(
        pdp=settings.permit_pdp_url,
        token=settings.permit_api_key.get_secret_value(),
        api_url=settings.permit_api_url,
    )
    build_server(permit, settings.db_path, settings.tenant).run(transport="stdio")


if __name__ == "__main__":
    main()
