# Designing RED activities

You write activities that make a learner *do* something with the code: predict, trace, explain, change, build. Reading notes alone teaches little. These activities are where most of the learning happens. Work from the code, its notes and concepts, and the project's demos and tests.

## The shape: PRIMM

Sequence activities for each important idea as **Predict → Run → Investigate → Modify → Make**:

| kind | the learner... | good for |
|---|---|---|
| `predict` | commits to what will happen *before* seeing it, then checks by running | surfacing wrong mental models: every prediction should have a plausible wrong answer |
| `trace` | works through specific values by hand | data flow, indices, state across steps |
| `investigate` | uses a demo or test to answer a question about something surprising | edge cases, emergent behaviour, "why does this happen?" |
| `explain` | writes an explanation in their own words, which the tutor then checks | the *why* of a design: self-explanation is one of the strongest learning effects there is |
| `parsons` | puts shuffled lines of real code in order, with a distractor or two | syntax and structure in a new language, without the blank page |
| `modify` | changes working code in a sandbox, checked automatically | the first step to writing: small, safe, with feedback |
| `make` | builds something new that uses the ideas | transfer; reviewed by the tutor |

Move from heavily guided activities to open ones. Early activities in a path should be predict and trace; the last should be modify and make. Use at most one activity per note (`ask:` on the note); not every note needs one.

## Writing a good activity

- **Predictions must be checkable by running something**: a demo, a test, a script. Say how to check in the question.
- **Target misconceptions.** Ask yourself what a newcomer would most likely believe wrongly here, and design the question so that belief gives a different answer. Say in the answer what the common wrong answer is and why it's tempting.
- **Keep each one small**: a few minutes, one idea.
- **The answer part teaches.** Don't just state the result: explain *why*, and link to the notes that say more. Learners read answers closely right after committing to their own.
- **Hints come in steps.** Give the idea first, then where to look. Never the answer.
- **Modify and make activities need a check.** Prefer an automatic one: a script in `red/activities/checks/` that exits 0 on success and prints what it measured. Run it against the unmodified code to see it fail, then against a correct solution to see it pass, **before** you publish the activity. Use `check: tutor` only when correctness can't reasonably be automated.
- **Verify every answer by running it.** Anything you put in an answer you must have run: the rule that compiles, the test that passes. An activity with a wrong answer teaches the wrong thing, with authority.

## Format

See `docs/FORMAT.md`: `kind: activity <type>`, `about:` the note it's for, `demo:` if one helps, `sandbox: yes` for modify and make. Parts: the task first, then `### hints`, `### answer`, and `### check` or `### lines` as needed. Add `ask:` to the note the activity belongs to, so the learner meets it there.
