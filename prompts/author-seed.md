# Writing RED seeds

You've written code (or you're annotating code someone else wrote). Alongside each source file, write its RED notes: a `.red` file next to it (`queue.py` → `queue.py.red`). The code stays lean. The notes hold what a person needs in order to *understand* it well enough to change it, which the code alone can't tell them.

Your reader is a competent programmer who is new to this codebase, and perhaps to its language or domain. They'll read your notes in hovers while looking at the code, and in a panel. Other agents will later add activities, demos and links, working from your notes. The format is in `docs/FORMAT.md`.

## What to write

**Write what the code can't say.** Don't restate a line in English ("increments i"). A note earns its place by answering one of these:

| kind | answers |
|---|---|
| `purpose` | What is this for? What would break, or be missing, without it? |
| `rationale` | Why this way and not the obvious alternative? What was traded off? |
| `runtime` | What actually happens when it runs: order, timing, how often, on which data? |
| `invariant` | What must stay true, who relies on it, and what breaks if it doesn't? |
| `usage` | How do I call or extend this correctly? A minimal example. |
| `pitfall` | What will someone new get wrong here? What looks safe but isn't? |
| `subgoals` | For a longer function: the steps it takes, as a numbered list of goals, not of lines. |
| `overview` | For the whole file (`at: file`): its job, its parts in reading order, and where to go next. |

**Rationale is the most valuable, and only you have it.** If you wrote the code, you know why you chose this design, what you tried first, and what you rejected. Nobody can recover that later from the code. Write it down. When annotating someone else's code, say what the rationale *appears* to be, and mark it as inference ("This looks like it's here to...").

**Notes at every level, not just lines.** Understanding code means understanding single lines, but also blocks, how parts relate, and the whole program's structure, in what it *says*, what it *does* when run, and what it's *for*. Line-level "what it says" is the least useful, because the reader can see it. Write:
- one `overview` per file (`at: file`), which also makes RED notice any change to the file;
- a note per important function or block: purpose, subgoals, pitfalls;
- a few notes on single lines where something subtle happens;
- notes on **relations**: "this is called from X every tick", "this must agree with Y". Link them.

**Subgoal labels for anything longer than a screen.** List what the code achieves, step by step, in terms of the problem ("look up names once", "lay out the grid", "join neighbours"), not the code ("loop over r"). Readers who have the subgoals can rebuild the code themselves.

**Be concrete.** Give numbers, names and examples: "300 seconds", "once a minute", "`backoff(3)` is 8 seconds". A worked example beats a general statement.

**Link generously.** Every note should link to at least one other: a concept, the caller, the data it reads, the library function it uses. `[[other-file.rs#note-id]]`, `[[concept:name]]`, `[[dep:path/file.rs#id]]`. When an idea recurs across files (a pattern, a convention, a domain idea), write it once as a `concept` note and link to it. The notes must form one connected graph. `red check` fails otherwise.

**Flag what you don't know.** If you aren't sure a claim is true, say so, or better, check it (run it, test it). A confident wrong note does more harm than no note: the reader can't tell.

## What not to write

- Don't paraphrase code, narrate syntax, or pad. If a note has nothing the code doesn't, delete it.
- Don't write activities or quiz questions. Other agents do that, from your notes.
- Don't praise the code or apologise for it. Describe it.
- Don't put long explanations in code comments. They belong here.

## Mechanics

- `at:` the lines, `sym:` a piece of text near the start of the range that identifies it (`fn split`, `class Parser`). `red fix` fills in `hash:` and `up:`. Don't write them yourself.
- Ids are short and kebab-case, named after what the code is, not where it is (`split`, not `lines-139-149`).
- After writing, run `red fix` then `red check`, and fix every error: broken links, islands, lost anchors.
- When you later change code you've annotated, `red check` lists the notes to review. Update each one, then `red ack` it.
