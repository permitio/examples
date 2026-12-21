"""Print a demo JWT for a user: python example/mint_token.py alice."""

import datetime
import os
import sys

import jwt

expires = datetime.datetime.now(datetime.UTC) + datetime.timedelta(hours=1)
claims = {"sub": sys.argv[1], "exp": expires}
print(jwt.encode(claims, os.environ["DEMO_JWT_SECRET"], algorithm="HS256"))
