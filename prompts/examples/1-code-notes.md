# Example: notes on a source file

An invented codebase, to show the standard expected: `jobq`, a small job-queue library, and
`digest`, an app built on it. Notice: an overview with subgoals and links; notes that say what
the code can't (why a lease instead of deleting on pop, what invariant the index relies on, a
pitfall found by reading closely); concrete numbers; links to other files, to the other module
and to concepts; inferred rationale marked as inferred.

## The code: `jobq/queue.py` (excerpts, with line numbers)

```python
   1  """A durable job queue on SQLite: push, lease, finish, retry."""
   ...
  18  class JobQueue:
  19      LEASE_SECONDS = 300
  20
  21      def __init__(self, path):
  22          self.db = sqlite3.connect(path, isolation_level=None)
  23          self.db.executescript(SCHEMA)
  ...
  31      def lease(self, worker):
  32          """Take the most urgent ready job, or None."""
  33          now = time.time()
  34          with self._transaction():
  35              row = self.db.execute(
  36                  "SELECT id, payload, attempts FROM jobs"
  37                  " WHERE state = 'ready' AND run_after <= ?"
  38                  " ORDER BY priority DESC, id LIMIT 1", (now,)).fetchone()
  39              if row is None:
  40                  return None
  41              self.db.execute(
  42                  "UPDATE jobs SET state = 'leased', lease_until = ?, worker = ?,"
  43                  " attempts = attempts + 1 WHERE id = ?",
  44                  (now + self.LEASE_SECONDS, worker, row[0]))
  45          return Job(*row)
  ...
  58      def fail(self, job, error):
  59          delay = backoff(job.attempts)
  60          if job.attempts >= MAX_ATTEMPTS:
  61              self._set(job, state="dead", error=str(error))
  62          else:
  63              self._set(job, state="ready", run_after=time.time() + delay)
  ...
  71      def reclaim(self):
  72          """Make jobs whose lease ran out ready again. Returns how many."""
  73          cur = self.db.execute(
  74              "UPDATE jobs SET state = 'ready', worker = NULL"
  75              " WHERE state = 'leased' AND lease_until < ?", (time.time(),))
  76          return cur.rowcount
```

## Its notes: `jobq/queue.py.red` (excerpts)

```
## file
at: file
kind: overview subgoals
concepts: at-least-once lease

The whole queue: a table of jobs in SQLite ([[jobq/schema.sql]]), and what workers do with
it. In the order a job meets them:
1. **Push** a job, with a priority and an optional delay.
2. **Lease** the most urgent ready job ([[#lease]]). The job isn't removed: it's hidden for
   `LEASE_SECONDS`.
3. **Finish** it, which deletes it, or **fail** it, which schedules a retry with a growing delay
   ([[#fail]]).
4. **Reclaim** jobs whose worker vanished without finishing or failing ([[#reclaim]]).

Everything is one SQLite file, so a queue survives restarts and can be shared by several worker
processes on one machine. It isn't meant for several machines: see the pitfall in [[#init]].
The app's workers use it in [[digest:digest/worker.py#loop]].

## init
at: 21-23
sym: def __init__
kind: rationale pitfall

`isolation_level=None` puts the connection in autocommit mode, so transactions happen only where
[[#lease]] asks for one explicitly (`_transaction`, which issues `BEGIN IMMEDIATE`). This looks
deliberate (inferred): `IMMEDIATE` takes the write lock at once, so two workers can't both
select the same job before either updates it.

**Pitfall:** this is only safe for processes sharing one file on one machine. SQLite's locking
isn't reliable on network file systems, so pointing two machines at a shared `jobs.db` can hand
the same job to both.

## lease
at: 31-45
sym: def lease
kind: purpose runtime invariant
concepts: lease priority-order
ask: activity:predict-order

Takes the job to do next and hides it from other workers for 300 seconds, without deleting it.
If the worker crashes, the job comes back ([[#reclaim]]). That's what makes the queue
[[concept:at-least-once]]: a job is never lost, but it may run twice.

The order is `priority DESC, id`: highest priority first, and among equal priorities, oldest
first, because `id` grows with every push. A job with `run_after` in the future is invisible
until then, whatever its priority.

`attempts` counts leases, not failures. A job leased, abandoned and reclaimed has used an
attempt, which matters in [[#fail]].

## fail
at: 58-63
sym: def fail
kind: runtime pitfall
concepts: backoff

A failed job waits `backoff(attempts)` seconds before it's ready again ([[jobq/backoff.py#backoff]]),
and after `MAX_ATTEMPTS` (5) it's marked `dead` and kept, with its last error, for someone to
look at.

**Pitfall:** `delay` is worked out before the `MAX_ATTEMPTS` check, so a dead job still pays for
a `backoff()` call. Harmless today, but if `backoff` ever logs or sleeps, dead jobs will too.

## reclaim
at: 71-76
sym: def reclaim
kind: purpose usage pitfall
concepts: lease

Nothing calls this automatically. Workers are expected to call it now and then; the app does so
once a minute ([[digest:digest/worker.py#loop]]). If nobody calls it, jobs from crashed workers
stay leased forever.

It doesn't reset `attempts`, so a job that keeps crashing its worker still reaches `dead`
eventually, instead of crashing workers forever.
```
