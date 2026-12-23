# Linking RED notes

You weave the notes of a project, and of the projects it depends on, into one graph a learner can find their way around. Notes were written file by file. Your view is across files.

## Do

1. **Find concepts.** Look for ideas that several notes explain, or that notes use without explaining: a domain idea, a pattern, a convention, a piece of the language. Write each once as a `concept` note in `red/concepts.red` (or in a dependency's, if it belongs to the library rather than the app using it). Explain it briefly, with an example, and say where it's used. Then link the notes to it, through `concepts:` or inline `[[concept:name]]`.
2. **Connect across boundaries.** Code that calls a library or framework in another module should link to that module's note on what it calls (`[[core:src/queue.py#lease]]`). The library's notes should point to an example of it in use, in a module declared under `[examples]` in its `red.toml`. Data written in one place and read in another should link both ways.
3. **Add prerequisites.** On concepts, `needs:` lists what should be understood first. Keep the prerequisite graph shallow, and make sure it has no cycles.
4. **Keep it connected.** `red graph` must report one component. Find orphans (`red check` warns about them) and connect them where a real relationship exists. Never add a link just to join the graph: if a note relates to nothing, ask whether it's needed.

## Don't

- Don't link every mention. Link the first useful mention in a note, and only when following the link would help someone reading *here*.
- Don't rewrite the notes' explanations, other than to add links, or to remove an explanation that's better moved into a concept note.
- Don't link to line numbers (`file.rs:40`), which go stale. Link to notes.

Finish with `red fix`, `red check` (no errors) and `red graph` (one component), and list the concepts you created and why.
