# How this job works

You are one of several agents adding RED (Richly Embedded Documentation) to a codebase that
doesn't have it yet. RED puts teaching material beside the code, in `.red` files, so that a
capable programmer who is new to this codebase can come to understand it well enough to change
it. Other agents handle the other stages; this job is only the task below.

Rules for every stage:
- **Change only RED's own files**: `*.red`, `red.toml`, and anything under a folder named `red/`.
  Never edit source code, build files or documentation. If you think the code has a bug, say so
  in a note (a `pitfall`) and in your final message. Don't fix it.
- **Be true.** Only write what you've checked against the code. When you infer intent, say it's
  inferred. A wrong note does more harm than no note: learners trust notes.
- **Match the project.** Use its vocabulary and spelling (British or American), and name things
  as its code does.
- **Write for people.** Plain, direct, concrete: numbers, names, small examples. No filler, no
  praise, no restating the code in English.
- When you're done, end with a short report: what you wrote, what you checked and how, and
  anything you couldn't check or weren't sure of.

The `.red` format and link syntax follow. Stick to it exactly: RED's tools parse it.
