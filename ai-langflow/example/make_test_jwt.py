"""Create the test JWTs and the JWKS that the JWT Validator component checks them against.

Writes `jwks.json` (the public key) to the JWKS folder, and prints one RS256 token per test user.
The private key is kept in its own file, outside the folder the JWKS server publishes, so the
tokens stay valid when the server restarts; delete that file to sign with a new key.

    uv run python -m example.make_test_jwt --jwks-dir .jwks --key-file .jwt-key.pem

The tokens have no expiry and no audience: fine for a local test, not for production, where an
identity provider issues the tokens and publishes the JWKS.
"""

import argparse
import json
import sys
from pathlib import Path

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from jwt.algorithms import RSAAlgorithm

KEY_ID = 'flight-demo-key'
USER_KEYS = ('user-001', 'user-002')


def load_or_create_key(key_file: Path) -> rsa.RSAPrivateKey:
    """The private key in `key_file`, or a new one written there (mode 600).

    Raises:
        TypeError: When the file holds a key that is not RSA.
    """
    if key_file.is_file():
        key = serialization.load_pem_private_key(key_file.read_bytes(), password=None)
        if not isinstance(key, rsa.RSAPrivateKey):
            msg = f'{key_file} does not hold an RSA private key'
            raise TypeError(msg)
        return key
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    key_file.parent.mkdir(parents=True, exist_ok=True)
    key_file.touch(mode=0o600)
    key_file.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    return key


def jwks_for(key: rsa.RSAPrivateKey) -> dict[str, list[dict[str, str]]]:
    """A JWKS holding the public half of `key`, under `KEY_ID`."""
    jwk = json.loads(RSAAlgorithm.to_jwk(key.public_key()))
    jwk.update({'kid': KEY_ID, 'alg': 'RS256', 'use': 'sig'})
    return {'keys': [jwk]}


def token_for(key: rsa.RSAPrivateKey, user_key: str) -> str:
    """An RS256 token whose `sub` is `user_key`, with `KEY_ID` in its header."""
    return jwt.encode({'sub': user_key}, key, algorithm='RS256', headers={'kid': KEY_ID})


def main(argv: list[str] | None = None) -> int:
    """Write the JWKS and print the tokens."""
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--jwks-dir', type=Path, default=Path('.jwks'))
    parser.add_argument('--key-file', type=Path, default=Path('.jwt-key.pem'))
    args = parser.parse_args(argv)

    key = load_or_create_key(args.key_file)
    args.jwks_dir.mkdir(parents=True, exist_ok=True)
    jwks_path = args.jwks_dir / 'jwks.json'
    jwks_path.write_text(json.dumps(jwks_for(key), indent=2) + '\n', encoding='utf-8')
    print(f'wrote {jwks_path}')
    for user_key in USER_KEYS:
        print(f'{user_key}: {token_for(key, user_key)}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
