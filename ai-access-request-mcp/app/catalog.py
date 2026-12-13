"""The demo's family, restaurants and dishes. The app's database and the Permit setup share them."""

from dataclasses import dataclass
from typing import Literal

Role = Literal["parent", "child"]

# The Permit resource, its roles, and the keys of the Elements that the setup creates.
RESOURCE = "restaurants"
PARENT_ROLE = "parent"
CHILD_ROLE = "child-can-view"
REVIEWER_ROLE = "_Reviewer_"
APPROVED_ROLE = "_Approved_"
ACCESS_ELEMENT = "restaurant-requests"
OPERATION_APPROVAL_ELEMENT = "dish-approval"
APPROVAL_MANAGEMENT_ELEMENT = "dish-requests"

# A child needs an approved operation approval to order a dish that costs more than this.
MAX_CHILD_PRICE = 10.0


@dataclass(frozen=True)
class FamilyMember:
    """A demo user. The username is also the user's key in Permit."""

    username: str
    role: Role

    @property
    def password(self) -> str:
        """The demo password, as in the original example."""
        return f"{self.username}_password"


@dataclass(frozen=True)
class Restaurant:
    """A restaurant. The key is its resource instance key in Permit."""

    key: str
    name: str
    allowed_for_children: bool
    dishes: tuple[tuple[str, float], ...]


FAMILY = (
    FamilyMember("joe", "parent"),
    FamilyMember("jane", "parent"),
    FamilyMember("henry", "child"),
    FamilyMember("rose", "child"),
)

RESTAURANTS = (
    Restaurant(
        "pizza-palace",
        "Pizza Palace",
        allowed_for_children=True,
        dishes=(("Cheese Pizza", 8.99), ("Pepperoni Pizza", 10.99), ("Veggie Pizza", 9.49)),
    ),
    Restaurant(
        "burger-bonanza",
        "Burger Bonanza",
        allowed_for_children=True,
        dishes=(("Classic Burger", 7.99), ("Deluxe Burger", 12.99), ("Fries", 3.49)),
    ),
    Restaurant(
        "fancy-french",
        "Fancy French",
        allowed_for_children=False,
        dishes=(("Escargot", 15.99), ("Foie Gras", 19.99), ("Truffle Pasta", 18.49)),
    ),
    Restaurant(
        "sushi-world",
        "Sushi World",
        allowed_for_children=False,
        dishes=(("California Roll", 6.99), ("Sushi Platter", 22.99), ("Tempura", 9.99)),
    ),
)
