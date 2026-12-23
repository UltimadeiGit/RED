# Task: plan RED for this codebase

Survey the codebase at `{{root}}` and decide how to organise its RED notes. Don't write notes yet.

Here are its files (source files, with line counts; vendored and generated ones left out):

```
{{files}}
```

{{readme}}

Do this:
1. **Read** enough to understand what the codebase is, how it's structured, and what someone
   would want to learn it *for*. Start with the README and entry points, then the core
   abstractions. Reading many files briefly beats reading a few closely.
2. **Decide the modules.** A module is a part of the codebase a learner would think of as one
   thing, with its own notes and concepts: a library, a framework, a service, each app built on them.
   A small codebase is usually one module at its root. Modules may depend on each other (an app
   depends on the library it's built on); a module's folder must not contain another module's folder
   unless the inner one is listed as a separate module too. For each module, write its
   `red.toml` (see the format: `name`, `title`, `[depends]` with relative paths, `[tutor]
   overview` listing its README or main doc if it has one). If one module mostly exists to use
   another, list it under the other's `[examples]`.
3. **Choose the files to annotate**: at most {{maxFiles}}, most important first. Prefer entry
   points, core abstractions, anything other code is built on, and files a newcomer would have
   to understand to make a typical change. Skip tests, unless they're the best explanation of
   behaviour, trivial files, and generated code.
4. **Name the concepts**: the ideas that recur across files, or that a newcomer must grasp
   first (domain ideas, patterns, conventions, parts of the language or framework that matter
   here). 10 to 30 for a substantial codebase, fewer for a small one. Give each a kebab-case id
   and one sentence.
5. **Say what a learner would want to be able to do** after learning this codebase: the goal
   of its learning path. Note two or three ideas for activities: places where a learner is
   likely to predict wrongly, or where a small change would teach a lot. Note whether the code
   can be run and driven from outside (tests, a CLI, scripts), which decides what demos and
   automatic checks are possible.

Then write the plan to `{{planFile}}` as JSON, exactly in this shape:

```json
{
  "summary": "two or three sentences on what this codebase is",
  "modules": [{ "name": "core", "root": "relative/path/or/.", "title": "...", "depends": ["other-module"] }],
  "files": [{ "path": "relative/path/from/codebase/root", "module": "core", "why": "one line" }],
  "concepts": [{ "id": "kebab-case", "module": "core", "idea": "one sentence" }],
  "goal": "what a learner should be able to do at the end",
  "activityIdeas": ["..."],
  "runnable": "how the code can be run, tested or driven, or 'no'"
}
```

List `files` in the order they should be annotated: what others build on comes first.
