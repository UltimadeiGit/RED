# Task: bring notes back in line with the code

The code has moved on, and RED has flagged the notes below. Review each as the guide on updating
notes says, with these differences:

- **Don't run `red ack`, and don't write `hash:` or `up:` lines.** Give a verdict instead (see
  below). RED acks the notes itself once it has checked your verdicts.
- `at:` lines have been moved to where the code is now. If the code a note describes has grown or
  shrunk, correct the range.
- {{runPolicy}}

Read the code as it is now, not only the diff. Change as little of a note as makes it true, and
keep its voice. **You weren't there when the code was changed**: say what it does, and mark any
reason you give for it as inferred, unless a comment or the code itself states it.

## The work

{{work}}

For a file whose notes are to be written, follow the author's guide: one `## file` note with
`at: file`, and a note on each part that matters. Link each to at least one existing note.

If the code of a changed file has new parts that a reader would ask about, give those notes too.

## Verdicts

Write `{{verdictFile}}`, a JSON list with exactly one entry for each of these notes:

{{judged}}

```json
[{ "note": "shop:src/cart.py.red#total", "verdict": "corrected", "why": "total() now rounds each line, not the sum; the example said 10.01 and is 10.02." }]
```

- `true`: the note holds as it is, and you haven't touched it.
- `corrected`: you changed it so that it holds.
- `removed`: its code is gone, and so is the note, and every link to it.

`why` is one or two sentences for the person who will approve this: what in the code settles it.
If you can't tell whether a note is true, correct it to say only what you can tell.

{{feedback}}
