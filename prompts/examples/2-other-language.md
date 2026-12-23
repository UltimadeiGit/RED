# Example: notes on a file in another language

From the same invented codebase: `jobq/schema.sql`. Notice: the notes explain the language
feature as it's used *here* (a partial index), say which code relies on which part, and link
the idea to a concept.

## The code

```sql
   1  CREATE TABLE IF NOT EXISTS jobs (
   2      id          INTEGER PRIMARY KEY AUTOINCREMENT,
   3      payload     TEXT    NOT NULL,
   4      priority    INTEGER NOT NULL DEFAULT 0,
   5      state       TEXT    NOT NULL DEFAULT 'ready'
   6                  CHECK (state IN ('ready', 'leased', 'dead')),
   7      run_after   REAL    NOT NULL DEFAULT 0,
   8      lease_until REAL,
   9      worker      TEXT,
  10      attempts    INTEGER NOT NULL DEFAULT 0,
  11      error       TEXT
  12  );
  13
  14  CREATE INDEX IF NOT EXISTS ready_jobs
  15      ON jobs (priority DESC, id) WHERE state = 'ready';
```

## Its notes (excerpts)

```
## jobs-table
at: 1-12
sym: CREATE TABLE IF NOT EXISTS jobs
kind: purpose invariant

One row per job, for its whole life. A job is `ready`, `leased` or `dead`; a finished job is
deleted, not given a fourth state, so the table only ever holds work still to do or to look at.

`AUTOINCREMENT` (rather than a plain `INTEGER PRIMARY KEY`) means ids are never reused, even
after the newest job is deleted. [[jobq/queue.py#lease]] relies on that: it breaks priority ties
by `id`, so a reused id would let a new job jump ahead of older ones.

`run_after` and `lease_until` are Unix times in seconds, as floats, from Python's `time.time()`.

## ready-index
at: 14-15
sym: CREATE INDEX IF NOT EXISTS ready_jobs
kind: rationale runtime
concepts: partial-index

A *partial* index ([[concept:partial-index]]): it only contains rows where `state = 'ready'`, in
exactly the order [[jobq/queue.py#lease]] asks for. Finding the next job reads the first entry,
however many leased or dead jobs the table holds.

It doesn't include `run_after`, so delayed jobs at the front of the index are skipped one by
one. With thousands of delayed high-priority jobs, leasing slows down. Worth knowing before
pushing many far-future jobs.
```
