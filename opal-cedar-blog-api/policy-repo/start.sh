#!/bin/sh
# Creates the bare policy repository and commits the mounted policy folder to it. Then it commits
# again whenever a file in that folder changes, and serves the repository read-only over git://
# for the OPAL server to clone and poll.
set -eu

repo=/srv/git/policy.git
if [ ! -d "$repo" ]; then
	git init --quiet --bare --initial-branch=main "$repo"
fi
publish-policy.sh "Initial policy"

(
	while sleep 3; do
		publish-policy.sh "Update policy" || echo "publish-policy: failed, retrying" >&2
	done
) &

exec git daemon --reuseaddr --export-all --base-path=/srv/git --informative-errors /srv/git
