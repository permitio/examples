"""The SQLite database: the family's sign-in details, the restaurants and their dishes."""

import sqlite3
from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from app.auth import hash_password
from app.catalog import FAMILY, RESTAURANTS, Role

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    username TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('parent', 'child')),
    hashed_password BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS restaurants (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    allowed_for_children INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS dishes (
    restaurant_key TEXT NOT NULL REFERENCES restaurants (key),
    name TEXT NOT NULL,
    price REAL NOT NULL,
    PRIMARY KEY (restaurant_key, name)
);
"""


@dataclass(frozen=True)
class User:
    """A signed-up family member."""

    username: str
    role: Role
    hashed_password: bytes


@contextmanager
def connect(path: Path) -> Generator[sqlite3.Connection]:
    """A connection that commits on success and always closes."""
    connection = sqlite3.connect(path)
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def init_db(path: Path) -> None:
    """Creates the tables and adds the demo family, restaurants and dishes that are missing."""
    with connect(path) as db:
        db.executescript(SCHEMA)
        known = {row[0] for row in db.execute("SELECT username FROM users")}
        db.executemany(
            "INSERT INTO users (username, role, hashed_password) VALUES (?, ?, ?)",
            [
                (member.username, member.role, hash_password(member.password))
                for member in FAMILY
                if member.username not in known
            ],
        )
        db.executemany(
            "INSERT OR IGNORE INTO restaurants (key, name, allowed_for_children) VALUES (?, ?, ?)",
            [(r.key, r.name, r.allowed_for_children) for r in RESTAURANTS],
        )
        db.executemany(
            "INSERT OR IGNORE INTO dishes (restaurant_key, name, price) VALUES (?, ?, ?)",
            [(r.key, name, price) for r in RESTAURANTS for name, price in r.dishes],
        )


def get_user(path: Path, username: str) -> User | None:
    """The user with that username, if there is one."""
    with connect(path) as db:
        row = db.execute(
            "SELECT username, role, hashed_password FROM users WHERE username = ?", (username,)
        ).fetchone()
    return None if row is None else User(row[0], row[1], row[2])


def list_dishes(path: Path, restaurant_key: str) -> list[tuple[str, float]]:
    """The dishes of a restaurant and their prices in dollars."""
    with connect(path) as db:
        rows = db.execute(
            "SELECT name, price FROM dishes WHERE restaurant_key = ? ORDER BY price",
            (restaurant_key,),
        ).fetchall()
    return [(name, price) for name, price in rows]


def find_dish(path: Path, restaurant_key: str, dish_name: str) -> tuple[str, float] | None:
    """A dish of a restaurant by name, in any letter case, with its price."""
    with connect(path) as db:
        row = db.execute(
            "SELECT name, price FROM dishes WHERE restaurant_key = ? AND name = ? COLLATE NOCASE",
            (restaurant_key, dish_name.strip()),
        ).fetchone()
    return None if row is None else (row[0], row[1])
