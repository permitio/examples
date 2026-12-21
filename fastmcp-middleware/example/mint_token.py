"""Print a demo JWT for a user: python example/mint_token.py alice."""

import datetime
import os
import sys

import jwt


def mint(user: str) -> str:
    """A JWT that names the user and is valid for an hour. A real one comes from your provider."""
    expires = datetime.datetime.now(datetime.UTC) + datetime.timedelta(hours=1)
    claims = {"sub": user, "exp": expires}
    return jwt.encode(claims, os.environ["DEMO_JWT_SECRET"], algorithm="HS256")


if __name__ == "__main__":
    print(mint(sys.argv[1]))
