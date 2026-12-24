# RED on GitHub

RED can check a repository's notes on every push, and have Claude review the ones that the code
has left behind. Claude never changes a branch by itself: it opens a pull request, with a verdict
and a reason for every note.

## What happens

1. **Check.** `red check` runs. If every note is up to date, that's all, and it costs nothing.
2. **Review.** If not, and there is a key, `red review` runs. Code that only moved is followed
   without an agent. For the rest, Claude gets the flagged notes and how their code changed, and
   must say for each whether it is still true, corrected or removed, and why. RED checks those
   verdicts, and only then acks the notes. What fails is undone, and reported as still open.
3. **Propose.** The changes become a pull request from `red/notes/BRANCH` onto `BRANCH`: the
   pull request's own branch, or the one pushed to.

The check still fails until the proposal is merged, as it should.

## Setting it up

**1. Add the workflow**, as `.github/workflows/red.yml`. For a repository with one `red.toml`, at its root:

```yaml
name: RED
on:
  push:
  pull_request:
jobs:
  notes:
    uses: UltimadeiGit/RED/.github/workflows/notes.yml@main
    permissions:
      contents: write
      pull-requests: write
    secrets:
      CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
      ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

To decide for yourself when RED changes, put a commit's hash in place of `main`, and the same one
after `#` in `red: npx --yes github:UltimadeiGit/RED#HASH`, under `with:`.

**2. Add a key** under *Settings > Secrets and variables > Actions*. One of:
- `CLAUDE_CODE_OAUTH_TOKEN`, for a Claude subscription: run `claude setup-token` and paste what it prints.
- `ANTHROPIC_API_KEY`, for the Claude API, which bills by use.

Without one, the check works as before and says that nobody reviewed the notes.

**3. Let it open pull requests**: *Settings > Actions > General > Workflow permissions > Allow GitHub
Actions to create and approve pull requests*. In an organisation, the organisation has to allow it first.

| `with:` | |
|---|---|
| `red` | the command that runs RED. It gets `check`, or `review --report FILE` and perhaps `--model NAME` |
| `branch` | the branch whose pushes are reviewed, if that isn't the default branch |
| `submodules` | `true` if the notes link into a submodule |
| `model` | the model that reviews |
| `claude-version` | the version of Claude Code |

A repository with several projects needs a command of its own that passes them all on, as in
`red review . demos/one demos/two --seed src/new.py`. `--seed` names files without any notes yet.

## What keeps it safe

- The job with Claude's key can only read the repository. The job that can write has no key, runs
  no agent, and takes only RED's own files: `*.red`, `red.toml` and folders named `red`.
- Claude has no shell, can't leave the repository's folder, and doesn't load its hooks or servers.
- Pull requests from forks get no secrets, so they are only checked.
- Anyone who can push a branch can change its workflows, and so reach the key. That's true of every
  secret on GitHub.

## What it can't do

It can only read, so it doesn't run activities' checks or demos. And it can't know *why* code was
changed. The best notes still come from whoever changed the code, in the same commit: treat a
proposal as a safety net.

## The same on your own machine

```sh
node cli/red.js review path/to/project            # with the claude CLI's login
node cli/red.js review path/to/project --dry-run  # just write the prompts, to read them first
```
