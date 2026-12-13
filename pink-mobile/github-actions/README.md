# A Permit environment for each pull request

Three GitHub Actions workflows that give each pull request its own Permit environment, test the
pull request's policy in it, and merge it into production when the pull request is merged. They
are the workflows of the Permit blog post
[Streamline CI/CD with Custom GitHub Actions](https://www.permit.io/blog/streamline-cicd-with-custom-github-actions).
For the API calls they make, see the Permit guide
[Policy life cycle with Permit](https://docs.permit.io/how-to/SDLC/CI-CD).

They are templates: GitHub runs workflows only from `.github/workflows/`, so they do nothing here.
They run only for pull requests that carry the `permissions` label.

| File           | Runs when a pull request       | What it does                                                                                                                                                       |
| -------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `new-env.yaml` | opens, reopens or gets a label | Creates the environment `pr-<branch>` and copies production's policy into it. An environment that exists already is left alone.                                    |
| `run-pdp.yaml` | gets a new commit              | Writes the branch's policy and demo data into `pr-<branch>` with `pnpm seed`, starts a PDP for that environment, and runs `pnpm check:policy` against it.          |
| `merging.yaml` | closes                         | If the pull request was merged, copies `pr-<branch>` into production, the pull request's version winning each conflict. Then deletes `pr-<branch>`, merged or not. |

The branch name becomes the environment key with each character other than letters, digits, `-`
and `_` replaced by `-`: branch `feature/new-plan` gets `pr-feature-new-plan`.

## Use them in your repository

1. Copy the three files into your repository's `.github/workflows/`.
2. In the repository's **Settings > Secrets and variables > Actions**, add:
   - the secret `PROJECT_API_KEY`: an API key of your Permit project, from the **Project API
     Keys** section of the Permit dashboard's **Settings > API Keys**. The workflows create, copy
     and delete environments, which an environment-level key can't do.
   - the variable `PERMIT_PROJECT_ID`: the project's ID or key (see
     [Get the project ID and environment ID](https://docs.permit.io/api/examples/get-project-and-env)).
3. Create the `permissions` label, and add it to the pull requests that change your policy.
4. Change `run-pdp.yaml`'s last three steps to your own setup and tests. As written, they run this
   folder's `pnpm seed` and `pnpm check:policy` from the repository root, as if Pink Mobile were
   your repository.

`PERMIT_API_URL` at the top of each file is Permit's API; change it if your workspace uses another
region. `SOURCE_ENV` in `new-env.yaml` and `TARGET_ENV` in `merging.yaml` name the environment
that pull requests start from and merge into.

## Notes

- A copy holds policy only: resources, roles, condition sets and their rules. Permit never copies
  users, tenants or resource instances, which is why `run-pdp.yaml` seeds the demo data itself.
- `run-pdp.yaml` starts the PDP after the seed, so the PDP's first sync already holds the
  branch's policy.
- The environment's API key is masked before any step can print it.
- `run-pdp.yaml` runs on new commits only. Push a commit after labelling a pull request to test
  it.
- GitHub gives no secrets to pull requests from forks, so these workflows fail for them.

## Changes from the blog post

The post shows earlier versions of these files. These are the same three steps, with fixes:

- **The branch name never goes into a script.** The post pasted
  `${{ steps.extract_branch.outputs.branch }}` into the scripts, so a branch named to look like
  shell code could run commands. The scripts now read `GITHUB_HEAD_REF` from the environment.
- **The API key is never printed.** The post echoed the new environment's API key to the job log.
- **Every API call fails the step on an error,** instead of passing an empty ID to the next call.
- **No duplicate environments:** a reopened or relabelled pull request reuses its environment.
- **A pull request closed without merging deletes its environment** instead of leaving it behind.
- **A label added after the pull request opened** creates the environment.
- **Pinned versions:** each action is pinned to a commit and the PDP to a version, instead of
  `@master`, `@v4` and `latest`, and the jobs get no GitHub token permissions beyond reading the
  code.

## Credits

Eli Moshkovich, Gabriel L. Manor and Razco wrote the original workflows in permitio/pink-mobile-demo-app.
