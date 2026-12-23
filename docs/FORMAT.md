# The RED format

## Projects

A folder with a `red.toml` is a RED project. Its notes are every `.red` file below it, except in folders that are projects of their own.

```toml
name = "digest"
title = "Digest, a newsletter sender"

[depends]          # projects this one builds on; links into them are tracked
jobq = "../jobq"

[examples]         # projects that use this one; linkable, but never tracked
digest = "../digest"

[tutor]
overview = ["README.md"]   # read by the tutor before every conversation

[sandbox]          # how to copy the project for modify/make activities
kind = "cargo"     # a crate inside a workspace, built as a workspace of its own
workspace = "../.."
```

## Notes

`src/queue.py.red` holds notes on `src/queue.py`. A `.red` file with no source file beside it (`red/concepts.red`, say) holds notes that stand alone. A `.red` file is Markdown. Text before the first note is a preamble, for people.

```
## lease
at: 31-45
sym: def lease
kind: purpose invariant
concepts: lease
ask: activity:predict-order
hash: 9c1e0d2b7a44
up: 3f1a9e07

Takes the job to do next and hides it from other workers for 300 seconds ([[src/worker.py#loop]]) ...

### deeper
Shown folded; for readers who want more.
```

- `## id`: starts a note. Ids are unique within a file.
- Metadata: `key: value` lines straight after the heading, up to the first blank line.
  - `at:` lines (`12-30`, `7`), or `file` for a note on the whole file.
  - `sym:` text found near the start of the range, used to find the code again after edits.
  - `kind:` one or more of `overview purpose runtime rationale invariant usage pitfall subgoals`, or `concept`, `path`, `step`, `demo`, `activity` (with `predict trace investigate explain parsons modify make`).
  - `concepts:` concept ids this note relies on.
  - `ask:` an activity the learner meets *before* the note. For predictions, the hover asks the question first.
  - `about:`, `demo:`, `visit:`, `needs:`: links with a role. `needs:` on a concept lists its prerequisites.
  - `sandbox: yes`: the activity gives the learner a sandbox.
  - `hash:` and `up:` are written by `red fix` and `red ack`. Don't edit them by hand.
- Body: Markdown. `### name` starts a named part: `deeper`, `hints`, `answer`, `check`, `lines`, `config`, `script`.

## Links

`[[target]]` or `[[target|label]]`, in bodies and in linking metadata:

| target | means |
|---|---|
| `#id` | a note in the same file |
| `src/worker.py#loop` | a note on a file, by path from the project root |
| `./x.rs#id`, `../x.rs#id` | the same, relative to this `.red` file |
| `src/worker.py` | that file's overview note |
| `concept:lease`, `activity:x`, `demo:x`, `path:x` | by kind and id, in this project or its dependencies |
| `jobq:src/queue.py#lease` | in another project, by its name |
| `jobq:concept:lease` | by kind, in a named project |
| `docs/design.md` | a plain file, opened as is |
| `src/x.rs:40` | a line (allowed, but warned about: lines go stale) |

## Keeping notes true: `red check`

| status | meaning | in CI |
|---|---|---|
| moved | the code is unchanged but elsewhere, or reflowed | error, fixed by `red fix` |
| unstamped | a new note without a hash yet | error, fixed by `red fix` |
| changed | the code under the note was edited | error until someone reviews the note and runs `red ack` |
| lost | the code and its `sym` are gone | error |
| upstream | a note this one links to was reviewed after a change | error until `red ack` |
| file-changed | the file changed outside any note | warning |
| broken link, island | a link goes nowhere, or notes can't be reached from the rest | error |
| orphan, no overview | a note has no links, or a file has no `at: file` note | warning |

Whitespace and line endings are ignored, so reformatting is never a change.

## CI

```yaml
# .github/workflows/red.yml
name: RED
on: [push, pull_request]
jobs:
  notes:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npx --yes github:<you>/red check --root apps/digest   # or a path to a checkout of red
      - run: npx --yes github:<you>/red check --root .
```

A bot may run `red fix` and commit the result, since `moved` and `unstamped` need no judgement. `changed` and `upstream` must be reviewed by a person or an agent (`prompts/review-change.md`).
