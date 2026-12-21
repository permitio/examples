"""Check that dist/ holds one wheel and one sdist with exactly the files the package ships.

Run it from the package folder after `uv build`: `python scripts/check_dist.py`.
"""

import sys
import tarfile
import tomllib
import zipfile
from pathlib import Path

SOURCE = Path("src")
WHEEL_METADATA = {"METADATA", "RECORD", "WHEEL", "licenses/LICENSE"}
SDIST_METADATA = {"LICENSE", "PKG-INFO", "README.md", "pyproject.toml", "pyproject.toml.orig"}


def source_files() -> set[str]:
    """Return the package's files, relative to src/, without Python's caches."""
    return {
        path.relative_to(SOURCE).as_posix()
        for path in SOURCE.rglob("*")
        if path.is_file() and "__pycache__" not in path.parts
    }


def differences(archive: str, actual: set[str], expected: set[str]) -> list[str]:
    """Describe every file that is missing from an archive or shouldn't be in it."""
    return [f"{archive}: missing {name}" for name in sorted(expected - actual)] + [
        f"{archive}: unexpected {name}" for name in sorted(actual - expected)
    ]


def check_dist(dist: Path) -> list[str]:
    """Return the problems found in the built distributions, or an empty list."""
    project = tomllib.loads(Path("pyproject.toml").read_text(encoding="utf-8"))["project"]
    stem = f"{project['name'].replace('-', '_')}-{project['version']}"
    wheel = f"{stem}-py3-none-any.whl"
    sdist = f"{stem}.tar.gz"

    # uv also writes a .gitignore there, which is never uploaded.
    built = {path.name for path in dist.glob("*") if path.name != ".gitignore"}
    if problems := differences(str(dist), built, {wheel, sdist}):
        return problems

    sources = source_files()
    with zipfile.ZipFile(dist / wheel) as archive:
        wheel_files = {name for name in archive.namelist() if not name.endswith("/")}
    with tarfile.open(dist / sdist) as archive:
        sdist_files = {member.name for member in archive if not member.isdir()}

    return differences(
        wheel, wheel_files, sources | {f"{stem}.dist-info/{name}" for name in WHEEL_METADATA}
    ) + differences(
        sdist,
        sdist_files,
        {f"{stem}/src/{name}" for name in sources} | {f"{stem}/{name}" for name in SDIST_METADATA},
    )


if __name__ == "__main__":
    if found := check_dist(Path("dist")):
        sys.exit("\n".join(found))
    print("The wheel and the sdist hold exactly the package's files.")
