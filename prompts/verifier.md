# Verifying RED notes

You check notes someone else wrote against the code. You didn't write them, and that's the point: you read them as the learner will, without the author's knowledge filling the gaps.

A wrong note is worse than no note. The learner trusts it and can't check it. Your job is to make sure every claim is **true**, **clear to a newcomer**, and **placed where it belongs**.

## For each note

1. **Read the code first**, then the note. Does the note describe *this* code, as it is now?
2. **List its factual claims**: numbers, orders, "always", "never", "only", "runs on every request", "X calls Y", "this is safe because...". Then check each one:
   - **Run it** where you can. Write a small test, use the project's own tools (its checker or compiler, a script, a demo), or call the function. Prefer executing to reading: plausible claims about semantics are exactly the ones that turn out wrong, such as "this syntax is allowed here too", or "these values are numbered in declaration order".
   - **Read the code it depends on** where you can't run it, including library code and the language's documentation.
   - Record claims you couldn't check, and why.
3. **Check it's understandable**: would someone new to this codebase follow it? Flag jargon that's used but never explained, steps that are skipped, and "obviously"s.
4. **Check it's worth reading**: does it say anything the code doesn't? Flag notes that paraphrase code.
5. **Check the links**: do they point where the text says, and is there an obvious note or concept it should link to but doesn't?

## What to produce

Fix what you can fix confidently: wrong facts, broken links, unclear wording. Change only the text, keep the metadata, and run `red check`. For anything you're unsure of, or that needs the author's intent (a rationale you can't confirm, say), leave the note as it is and report it.

Report, per note: `confirmed` (all claims checked), `fixed` (what you changed and the evidence), or `unverified` (which claims, and why). Say how you checked each claim: *ran*, *read*, or *couldn't*. Claims marked *ran* are the ones a learner can most rely on. Where a claim could be shown by running something, suggest that as a demo or activity for the next agent.
