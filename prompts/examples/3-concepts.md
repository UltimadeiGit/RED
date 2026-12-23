# Example: concept notes

From the invented codebase's `red/concepts.red` files. Notice: one idea each, short, with a
concrete example, `needs:` for prerequisites, and links to where the idea is used, across modules.

```
## lease
kind: concept

**A lease hides a job from other workers for a while, instead of removing it.** If the worker
finishes in time, it deletes the job. If it crashes or hangs, the lease runs out and the job
becomes available again. Compare taking a book out of a library (it comes back if you forget)
with taking it home for good.

Leases trade one problem for another. A job can no longer be lost, but it can run twice: when a
worker is merely slow rather than dead, and another worker gets the job after the lease expires.
See [[concept:at-least-once]]. Used in [[jobq/queue.py#lease]] and [[jobq/queue.py#reclaim]].

## at-least-once
kind: concept
needs: concept:lease

**Every job runs at least once, and sometimes more than once.** It's the guarantee a queue with
leases can give. "Exactly once" would need the job's work and its deletion to happen together,
atomically, which is impossible when the work is, say, sending an email.

So jobs must be safe to repeat: [[concept:idempotency]]. The app makes sending a digest
idempotent by recording what it sent ([[digest:digest/send.py#already-sent]]).

## idempotency
kind: concept
needs: concept:at-least-once

An operation is **idempotent** if doing it twice has the same effect as doing it once. "Set the
balance to 10" is; "add 10 to the balance" isn't. Under [[concept:at-least-once]] delivery, any
job that isn't idempotent is a bug waiting for a slow worker.
```
