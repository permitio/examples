from pathlib import Path

import jwt
import pytest
from pydantic import SecretStr, ValidationError

from app import db
from app.auth import create_token, hash_password, read_token, verify_password
from tests.fakes import make_settings

SECRET = "a-test-secret-of-at-least-32-bytes"


def test_init_db_adds_the_family_and_is_idempotent(tmp_path: Path) -> None:
    path = tmp_path / "food.db"
    db.init_db(path)
    db.init_db(path)
    henry = db.get_user(path, "henry")
    assert henry is not None
    assert henry.role == "child"
    assert verify_password("henry_password", henry.hashed_password)
    assert db.get_user(path, "nobody") is None
    assert len(db.list_dishes(path, "pizza-palace")) == 3


def test_dishes_are_sorted_by_price_and_found_in_any_case(tmp_path: Path) -> None:
    path = tmp_path / "food.db"
    db.init_db(path)
    prices = [price for _, price in db.list_dishes(path, "sushi-world")]
    assert prices == sorted(prices)
    assert db.find_dish(path, "pizza-palace", "  pepperoni PIZZA ") == ("Pepperoni Pizza", 10.99)
    assert db.find_dish(path, "pizza-palace", "Fries") is None
    assert db.list_dishes(path, "nowhere") == []


def test_passwords() -> None:
    hashed = hash_password("secret")
    assert verify_password("secret", hashed)
    assert not verify_password("Secret", hashed)


def test_tokens() -> None:
    token = create_token("rose", SECRET, 5)
    assert read_token(token, SECRET) == "rose"
    assert read_token(token, SECRET.upper()) is None
    assert read_token("not a token", SECRET) is None


def test_expired_and_incomplete_tokens_are_refused() -> None:
    assert read_token(create_token("rose", SECRET, -1), SECRET) is None
    no_expiry = jwt.encode({"sub": "rose"}, SECRET, algorithm="HS256")
    assert read_token(no_expiry, SECRET) is None


def test_a_short_jwt_secret_is_refused(tmp_path: Path) -> None:
    with pytest.raises(ValidationError, match="at least 32 bytes"):
        make_settings(tmp_path, jwt_secret=SecretStr("short"))
    assert make_settings(tmp_path, jwt_secret=SecretStr("")).jwt_secret.get_secret_value() == ""
