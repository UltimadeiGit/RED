# Task: write the seed notes for one file

Write `{{redFile}}`: the RED notes on `{{file}}` (module `{{module}}`, whose root is `{{moduleRoot}}`).
Read the file itself first, all of it, then whatever it depends on or is used by, as much as you
need to explain it truly.

What this codebase is: {{summary}}

Why this file was chosen: {{why}}

## What to write

Follow the author's guide below, and aim for the standard of the examples after it. In particular:
- One `## file` note with `at: file` and `kind: overview subgoals`: the file's job, its parts in
  reading order as a numbered list with links to their notes, and where it sits in the whole.
- A note on each important function, type, block or rule, anchored with `at:` (line numbers as
  they are now) and `sym:` (text from the first line or two of the range, such as `fn split` or
  `class Parser`). Kinds from: purpose, rationale, runtime, invariant, usage, pitfall, subgoals.
- Look hard for what a newcomer would get wrong, and for invariants other code silently relies
  on. Those are the most valuable notes. Mark inferred rationale as inferred.
- Link as you go: `[[#id]]` within this file; `[[path/from/module/root#id]]` to notes on other
  files in this module; `[[other-module:path#id]]` across modules; and `[[concept:id]]`, or
  `concepts: id id` in the metadata, for concepts. The planned concepts are listed below. Link
  to them freely, even though they aren't written yet. Link to other files' notes only if they
  are in the list of existing notes below, or are files that will be annotated later (also
  below); an agent later checks every link.
- Don't write `hash:` or `up:` lines. RED adds them.
- Usually 5 to 15 notes for a file of a few hundred lines. More for a dense, central file, and
  fewer for a simple one.

## Planned concepts

{{concepts}}

## Notes that already exist on other files (link to these by key)

{{existing}}

## Files that will be annotated later (you may link to their file notes: `[[path]]`)

{{later}}

{{feedback}}
