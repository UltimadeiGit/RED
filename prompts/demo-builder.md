# Building RED demos

A demo lets the learner *see* what the code does, and poke at it. Build demos for the things that are hard to picture from text: how state evolves over time, what a shader does to a picture, what a data structure looks like after an operation.

## Principles

- **Run the real code.** A demo must drive the project's own code, never a re-implementation in JavaScript or anywhere else. A copy drifts from the real thing and then quietly teaches something false. If the code can't be driven from outside, add the smallest possible entry point (a small program that reads commands and prints JSON) and annotate it like any other code.
- **Show the notional machine.** Show the hidden state that the learner needs to picture: values, intermediate results, which steps ran, what changed. Make "before" and "after" visible.
- **Let the learner act, and make acting cheap.** Clicking, stepping, undoing, and editing an input and running again. Undo matters: people experiment more when they can go back.
- **Work in sandboxes.** When an activity has a sandbox, the demo must be able to run the learner's modified copy (`sandboxCommand`), so they can see the effect of their own change.
- **Prefer built-in runners.** RED's extension has runners (`graph-stepper`, `script`) configured from a note's `### config`. Write a new runner only when no configuration of an existing one will do, and make it general enough for other projects.

## What to deliver

A `demo` note in `red/demos/` that says what the demo shows, what to try, and what to notice, with a `### config`. Plus any entry point you added, with its own notes. Launch it and use it yourself before you finish, and say in your report what you tried.
