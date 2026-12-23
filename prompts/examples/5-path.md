# Example: a learning path

From the invented codebase's `red/paths/how-jobs-run.red` (first steps). Notice: outcomes first,
concrete before abstract, one question threaded through, and an activity at almost every step.

```
## how-jobs-run
kind: path
concepts: lease at-least-once idempotency

**How a job gets run, and how to change it safely.** About an hour over ten steps. You'll learn:
- how `jobq` stores jobs and hands them to workers;
- why a job can run twice, and how the app copes;
- how to change retry behaviour, with a test to prove it.

Keep one question in mind throughout: *what happens to a job if its worker is unplugged halfway
through?*

## step-run
kind: step
visit: [[README.md]]

**1. Run it.** Start two workers and push ten jobs, as the README shows. Watch which worker takes
which job.

## step-table
kind: step
visit: [[jobq/schema.sql#jobs-table]]

**2. Where jobs live.** One table, three states. Read the notes, then list the states a job passes
through, from push to done.

## step-lease
kind: step
visit: [[jobq/queue.py#lease]]
ask: activity:predict-order

**3. Taking a job.** Predict the order first, then read how `lease` chooses.
```
