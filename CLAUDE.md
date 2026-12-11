# CLAUDE.md

Rules for anyone, human or agent, opening a pull request in this repo.

## Pull requests

- Every pull request names its Linear issue (an ID such as `PER-12345`) in its description, in a
  `## Linear issue` section at the top.
- CI checks this: the "Linear issue" job (`.github/workflows/linear-issue.yaml`) fails unless the
  title or description holds a Linear issue ID.
- Dependabot pull requests are exempt.
