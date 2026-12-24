# Task: build a demo

Module `{{module}}` (root `{{moduleRoot}}`). Follow the demo builder's guide below. You may add a
small entry-point program under `{{moduleRoot}}/red/demos/` that drives the project's own code,
but must not change existing source files (say in your report if the build configuration would
need a change to include it, and what). Write the demo note in `{{moduleRoot}}/red/demos/demos.red`
with a `### config` for one of RED's runners:

- `graph-stepper`: a program that reads commands on stdin and answers one JSON line each
  (`state` returns `{ "nodes": [{ "id", "class", "attrs" }], "edges": [[class, from, to]] }`;
  `apply`/`all`/`find`/`undo` as you design them), and config with `command`, `cwd`, `layout`,
  `color`, `click` and `buttons`;
- `script`: a command with `{script}` and `{out}` placeholders that runs the program from a
  script and saves pictures into a folder, with the script in a `### script` part. If the script's
  lines are timed in ticks, say how many there are in a second with `"ticksPerSecond"`.

How the code can be run: {{runnable}}. {{runPolicy}}

## Notes available, by key

{{index}}

{{feedback}}
