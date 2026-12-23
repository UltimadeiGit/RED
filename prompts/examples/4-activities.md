# Example: activities

From the invented codebase's `red/activities/activities.red`. Notice: each has a plausible wrong
answer, a way to check by running something, an answer that teaches *why*, and, for the modify
activity, an automatic check that was run against the original code (fails) and a correct
solution (passes) before it was published.

```
## predict-order
kind: activity predict
about: [[jobq/queue.py#lease]]

Three jobs are pushed in this order: A (priority 1), B (priority 5), C (priority 5, with a delay
of 60 seconds). A worker calls `lease()` straight away, then again, then again. Which job does
each call return? Write your answer, then check with `python -m jobq.demo order`.

### answer
B, then A, then `None`. B and C share the highest priority, but C isn't ready for 60 seconds,
and `run_after` is checked before priority counts. So B comes first, then A. The third call
finds nothing ready: C is still waiting.

The usual wrong answer is B, C, A: reading `ORDER BY priority DESC` and missing the `WHERE`
above it.

## explain-lease
kind: activity explain
about: [[concept:lease]]

In two or three sentences of your own: why does `lease()` hide the job for 300 seconds instead
of deleting it when a worker takes it? What would go wrong if it deleted it? Then ask the tutor
to check your explanation.

### answer
If taking a job deleted it, a worker that crashed halfway would lose the job forever. Hiding it
means it comes back if the worker never says it finished. The cost is that a slow (not crashed)
worker's job can come back and run twice, which is why jobs must be idempotent
([[concept:idempotency]]).

## parsons-reclaim
kind: activity parsons
about: [[jobq/queue.py#reclaim]]

Put these lines in order to make `reclaim`. One line doesn't belong.

### lines
```
def reclaim(self):
    cur = self.db.execute(
        "UPDATE jobs SET state = 'ready', worker = NULL"
        " WHERE state = 'leased' AND lease_until < ?", (time.time(),))
    return cur.rowcount
        " WHERE state = 'leased' AND lease_until > ?", (time.time(),))  //! distractor
```

### answer
The distractor uses `>`, which would reclaim every job whose lease *hasn't* run out: it would
take jobs away from workers still working on them.

## modify-max-attempts
kind: activity modify
about: [[jobq/queue.py#fail]]
sandbox: yes

**Make failed jobs give up after 3 attempts instead of 5**, and keep their last error. Work in
the sandbox, then press Check.

### hints
Where is the limit decided? Is it used anywhere else?

### check
```
python -m pytest -q red/activities/checks/test_max_attempts.py
```

### answer
`MAX_ATTEMPTS = 3` in `jobq/queue.py`. Remember that `attempts` counts *leases*, not failures
([[jobq/queue.py#lease]]), so a job reclaimed after a crash also uses one of its three.
```
