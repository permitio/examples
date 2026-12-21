#!/usr/bin/env bash
# Checks that the current commit may be released under a tag named <package>-v<version>: the tag
# matches the name and version in the folder's pyproject.toml, and the commit is on origin/main.
#
# Usage: .github/scripts/check-release-tag.sh <package folder> <tag>
set -euo pipefail

if [[ $# -ne 2 ]]; then
	echo "Usage: $0 <package folder> <tag>" >&2
	exit 2
fi
folder=$1
tag=$2

project=$(uv version --project "$folder" --output-format json)
expected=$(jq -er '"\(.package_name)-v\(.version)"' <<<"$project")
if [[ $tag != "$expected" ]]; then
	echo "Tag '$tag' doesn't match $folder/pyproject.toml, which needs '$expected'." >&2
	exit 1
fi

commit=$(git rev-parse HEAD)
if ! git merge-base --is-ancestor "$commit" origin/main; then
	echo "Commit $commit isn't on main. Merge it first, then tag the commit on main." >&2
	exit 1
fi

echo "$tag matches $folder/pyproject.toml, and commit $commit is on main."
