# Updating RED notes after a code change

`red check` reports notes whose code has changed (`changed`), notes that link to reviewed notes (`upstream`), and files changed outside their notes (`file-changed`, a warning). Moved code is fixed mechanically by `red fix`. What's left needs judgement.

For each reported note:
1. Look at what changed in the code (`git diff`) and read the note against the code as it is now.
2. Decide:
   - **Still true.** Run `red ack <note>`. Say why in one line of your report.
   - **Partly wrong.** Edit the note so it's true again, keeping what's still right, then `red ack`.
   - **The code it described is gone.** Delete the note, or move it to where the behaviour now lives, and fix links to it.
3. Check the note's **activities, demos and checks** too. Run an activity's check against a correct solution, and run a demo's command. An activity whose answer is no longer true is worse than a wrong note.
4. For `file-changed`: read the file's overview and ask whether the new code needs notes of its own (write them as in `author-seed.md`).

Never `red ack` a note you haven't read against the new code. That defeats the whole point of the check.
