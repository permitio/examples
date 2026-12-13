#!/bin/sh
# Commits the current contents of the mounted policy folder (/policy) to the repository's main
# branch, if they changed. The OPAL server sees the new commit on its next poll and sends the
# policy to its clients. start.sh runs this every few seconds; to run it yourself:
#   docker compose exec policy-repo publish-policy.sh "Your commit message"
set -eu

repo=/srv/git/policy.git
source_dir=/policy
message="${1:-Update policy}"

if [ ! -d "$source_dir" ]; then
	echo "publish-policy: $source_dir is missing; mount the policy folder there" >&2
	exit 1
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

git clone --quiet "$repo" "$work"
cd "$work"
git checkout --quiet -B main
find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -R "$source_dir"/. .
git add --all

if git rev-parse --verify --quiet HEAD >/dev/null && git diff --cached --quiet; then
	# Quiet in the watch loop; a person running it in a terminal gets an answer.
	if [ -t 1 ]; then
		echo "publish-policy: no changes in $source_dir"
	fi
	exit 0
fi

git -c user.name="Policy author" -c user.email="policy@tinytodo.example" \
	commit --quiet --message "$message"
git push --quiet origin main
echo "publish-policy: committed $(git rev-parse --short HEAD) \"$message\""
