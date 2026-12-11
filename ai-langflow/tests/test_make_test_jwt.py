import json
import stat
from pathlib import Path

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from example import make_test_jwt


def run(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> dict[str, str]:
    assert (
        make_test_jwt.main(
            ['--jwks-dir', str(tmp_path / 'public'), '--key-file', str(tmp_path / 'key.pem')]
        )
        == 0
    )
    lines = capsys.readouterr().out.splitlines()
    return dict(line.split(': ', 1) for line in lines if line.startswith('user-'))


def test_tokens_verify_against_the_written_jwks(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    tokens = run(tmp_path, capsys)

    jwks = jwt.PyJWKSet.from_json((tmp_path / 'public' / 'jwks.json').read_text())
    key = jwks[make_test_jwt.KEY_ID]
    assert key.algorithm_name == 'RS256'
    for user_key, token in tokens.items():
        assert jwt.get_unverified_header(token)['kid'] == make_test_jwt.KEY_ID
        assert jwt.decode(token, key, algorithms=['RS256'])['sub'] == user_key
    assert set(tokens) == set(make_test_jwt.USER_KEYS)


def test_the_jwks_holds_no_private_key(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    run(tmp_path, capsys)

    (entry,) = json.loads((tmp_path / 'public' / 'jwks.json').read_text())['keys']
    assert entry['kty'] == 'RSA'
    assert not {'d', 'p', 'q', 'dp', 'dq', 'qi'} & set(entry)


def test_a_second_run_keeps_the_key(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    first = run(tmp_path, capsys)
    jwks = (tmp_path / 'public' / 'jwks.json').read_text()

    second = run(tmp_path, capsys)

    assert second == first
    assert (tmp_path / 'public' / 'jwks.json').read_text() == jwks


def test_the_private_key_is_owner_only(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    run(tmp_path, capsys)

    assert stat.S_IMODE((tmp_path / 'key.pem').stat().st_mode) == 0o600


def test_a_key_file_that_is_not_rsa_is_refused(tmp_path: Path) -> None:
    key_file = tmp_path / 'key.pem'
    key_file.write_bytes(
        ec.generate_private_key(ec.SECP256R1()).private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )

    with pytest.raises(TypeError, match='does not hold an RSA private key'):
        make_test_jwt.load_or_create_key(key_file)
