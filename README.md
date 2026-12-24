# RED: Richly Embedded Documentation

Code written by agents can be understood by people, if the understanding is built alongside it. RED keeps code lean and puts the teaching beside it:

- **Notes** (`.red` files next to source files) explain what the code can't say about itself: purpose, rationale, what happens at runtime, invariants, pitfalls, subgoals. The agent writing the code writes the first notes (*seeds*).
- **Other agents** then check the notes against the code, link them into one graph across projects, and add **activities** (predict, trace, explain, Parsons, modify, make), **demos** that run the real code, and **paths** through it all.
- **A tutor**, given the notes nearest the learner's cursor, their background and what they've done, guides with questions rather than answers.
- **`red check`** in CI keeps notes true: moved code is followed automatically, and edited code flags its notes for review. **`red review`** has an agent do that review and propose the changes in a pull request.

## Layout

| | |
|---|---|
| `core/` | the format, anchoring, checks, sandboxes, tutor context and model providers (plain Node, no dependencies except the Anthropic SDK) |
| `cli/red.js` | `red check`, `fix`, `ack`, `review`, `graph`, `show`, `context`, `sandbox`, `generate` |
| `vscode/` | the VS Code extension: hovers, lenses, problems, the RED panel, paths, demos, the tutor |
| `prompts/` | the agent roles: `author-seed`, `verifier`, `linker`, `activity-designer`, `demo-builder`, `path-curator`, `review-change`, and `tutor` |
| `docs/FORMAT.md` | the file format, links and statuses |
| `docs/CI.md` | checking notes on GitHub, and having Claude review them there |

## Adding RED to a codebase that has none

```sh
node cli/red.js generate path/to/codebase                       # with the claude CLI's login (e.g. a Claude subscription)
node cli/red.js generate path/to/codebase --runner anthropic    # with the API (ANTHROPIC_API_KEY)
node cli/red.js generate path/to/codebase --dry-run             # just write the prompts, to read them first
```

It works as a person would hand the job out: **plan** (modules, files, concepts, a goal), **seed** notes on each file,
**verify** them against the code, **link** them with concepts into one graph, design **activities**, and curate a
**path**; **demos** with `--demos`. RED checks every agent's output itself and sends problems back to the agent.
Progress is kept in `.red-gen/` (add it to `.gitignore`), so an interrupted run carries on where it stopped; the
agents' reports are in `.red-gen/logs/` and a summary in `.red-gen/report.md`.

Agents may only write RED's own files (`*.red`, `red.toml`, `red/`). Through the API this is enforced by RED's tools.
Command-line agents are checked after each task, and any other file they changed is restored from git where that's safe.
`--allow-run` lets agents run commands to check claims, which makes notes more reliable but runs code the agent chooses:
use it on code you trust, or in a container.

Runners: `claude-code` (default), `anthropic`, `codex` and `gemini` (untested presets), or `command` for any other agent
CLI (`--command "agent --flag {prompt_file}"`). The prompts are in `prompts/generate/`, the role guides in `prompts/`, and
examples of the standard expected in `prompts/examples/`, from an invented codebase.

## Use

```sh
npm install
node cli/red.js check --root path/to/project
node cli/red.js review path/to/project  # an agent reviews what check flags
npm test                                # the tests
cd vscode && node build.mjs --install   # build and install the extension
```

In VS Code: hover over annotated code, open **RED** in the activity bar for paths, run **RED: Explore the concept graph** (or the graph icon on the Paths view, or **Show in the graph** on any note) to see how everything connects, and press `Ctrl+Alt+T` to ask the tutor about the code at the cursor. Set a key with **RED: Set the tutor's API key**, or point `red.tutor.provider` at a local model (`openai-compatible`, e.g. Ollama at `http://localhost:11434/v1`). **RED: Tell the tutor about yourself** writes the profile the tutor reads.

The explorer hides each `.red` file that sits beside its source file, and marks the source file with an **R** instead. Right-click in the code and choose **Open this file's .red file** to edit the notes. To see the files again, set `"**/*.red": false` under `files.exclude` in your settings. Notes that stand alone, such as `red/concepts.red`, always show.

What RED keeps about you (profile, progress, what the tutor has noticed, sandboxes) is in `~/.red`, and never in the repository.
