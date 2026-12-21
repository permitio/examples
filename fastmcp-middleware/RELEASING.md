# Releasing permit-fastmcp

Pushing a tag named `permit-fastmcp-v<version>` runs
`.github/workflows/fastmcp-middleware-publish.yaml`. It checks the tag, runs the tests, builds the
package once, publishes it to [PyPI](https://pypi.org/project/permit-fastmcp/) and creates a GitHub
release.

## Release a version

1. In a pull request, set the version and commit `pyproject.toml` and `uv.lock`. In
   [CHANGELOG.md](CHANGELOG.md), describe the version and give it the release date.

   ```bash
   cd fastmcp-middleware
   uv version 0.2.1
   ```

2. Merge the pull request once its checks pass.
3. As a repository admin, tag the merged commit on `main`, from the repository root. The script is
   the workflow's own check, so a wrong tag stops here.

   ```bash
   git switch main
   git pull --ff-only
   .github/scripts/check-release-tag.sh fastmcp-middleware permit-fastmcp-v0.2.1
   git tag permit-fastmcp-v0.2.1
   git push origin permit-fastmcp-v0.2.1
   ```

4. Approve the `pypi` deployment in the workflow run.

If a job fails for a temporary reason, re-run the failed jobs. PyPI never accepts the same version
twice, so a fix to the code needs a new version and a new tag.

## One-time setup

All three steps are needed before the first tag. The workflow that runs is the one in the tagged
commit, so its own checks can't stop someone who edits it: the environment and the tag rule do.

1. **GitHub environment.** In the
   [environment settings](https://github.com/permitio/examples/settings/environments), create an
   environment named `pypi`:
   - Required reviewers: the people who may approve a release.
   - Deployment branches and tags: "Selected branches and tags", with one rule of type **tag**,
     `permit-fastmcp-v*`, and no branch rule.
   - No secrets.
2. **Tag rule.** In [Rules > Rulesets](https://github.com/permitio/examples/settings/rules), create a
   tag ruleset named `permit-fastmcp releases`:
   - Enforcement status: Active.
   - Bypass list: the Repository admin role only.
   - Target tags: include by pattern `permit-fastmcp-v*`.
   - Rules: Restrict creations, Restrict updates and Restrict deletions.
3. **PyPI trusted publisher.** As an owner of the project, open its
   [publishing settings](https://pypi.org/manage/project/permit-fastmcp/settings/publishing/) and add
   a GitHub publisher:

   | Field            | Value                             |
   | ---------------- | --------------------------------- |
   | Owner            | `permitio`                        |
   | Repository name  | `examples`                        |
   | Workflow name    | `fastmcp-middleware-publish.yaml` |
   | Environment name | `pypi`                            |

   Then remove any publisher for the old `permitio/permit-fastmcp` repository, and revoke the API
   tokens that can upload this project.
