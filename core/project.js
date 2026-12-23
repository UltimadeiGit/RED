'use strict';
// Projects, the notes in them, and how links between notes are resolved.
//
// A project is a folder with a red.toml. Its notes are in every .red file below
// it, except in folders that are projects of their own. `src/queue.py.red` holds
// notes on `src/queue.py`; a .red file with no source beside it (such as
// `red/concepts.red`) holds notes that stand alone.

const fs = require('fs');
const path = require('path');
const { parse } = require('./format');
const { parseToml } = require('./toml');

const SKIP = new Set(['.git', 'node_modules', 'target', '.red-sandbox']);
const SUGAR = ['concept', 'activity', 'demo', 'path'];

class Workspace {
  constructor() {
    this.projects = new Map(); // by absolute root
  }

  // Loads the project at `root` and everything it depends on.
  load(root) {
    root = path.resolve(root);
    if (this.projects.has(root)) return this.projects.get(root);
    const config = parseToml(fs.readFileSync(path.join(root, 'red.toml'), 'utf8'));
    const project = new Project(this, root, config);
    this.projects.set(root, project);
    project.deps = new Map();
    project.examples = new Map();
    for (const [name, rel] of Object.entries(config.depends || {})) {
      project.deps.set(name, this.load(path.resolve(root, rel)));
    }
    // Projects that use this one, to point to as examples. Links to them resolve,
    // but changes in them never ask for this project's notes to be reviewed.
    for (const [name, rel] of Object.entries(config.examples || {})) {
      project.examples.set(name, this.load(path.resolve(root, rel)));
    }
    project.read();
    return project;
  }

  // The project that owns a file: the nearest folder above it with a red.toml.
  static findRoot(file) {
    let dir = path.dirname(path.resolve(file));
    for (;;) {
      if (fs.existsSync(path.join(dir, 'red.toml'))) return dir;
      const up = path.dirname(dir);
      if (up === dir) return null;
      dir = up;
    }
  }

  allNotes() {
    return [...this.projects.values()].flatMap((p) => p.notes);
  }

  note(key) {
    for (const p of this.projects.values()) {
      const n = p.byKey.get(key);
      if (n) return n;
    }
    return null;
  }
}

class Project {
  constructor(workspace, root, config) {
    this.workspace = workspace;
    this.root = root;
    this.config = config;
    this.name = config.name || path.basename(root);
  }

  read() {
    this.files = new Map(); // .red path relative to root -> parsed file
    this.notes = [];
    this.byKey = new Map();
    this.errors = [];
    for (const abs of walk(this.root, this.root)) {
      const rel = toPosix(path.relative(this.root, abs));
      this.addFile(rel, fs.readFileSync(abs, 'utf8'));
    }
  }

  addFile(rel, text) {
    const parsed = parse(text, rel);
    const sourceRel = rel.slice(0, -'.red'.length);
    const source = fs.existsSync(path.join(this.root, sourceRel)) ? sourceRel : null;
    parsed.source = source;
    this.files.set(rel, parsed);
    this.errors.push(...parsed.errors.map((e) => ({ ...e, project: this.name })));
    for (const n of parsed.notes) {
      n.project = this;
      n.source = source;
      n.key = `${this.name}:${rel}#${n.id}`;
      this.notes.push(n);
      this.byKey.set(n.key, n);
    }
  }

  // Reads one .red file again, after it has been edited.
  reload(rel) {
    const old = this.files.get(rel);
    if (old) {
      for (const n of old.notes) this.byKey.delete(n.key);
      this.notes = this.notes.filter((n) => n.file !== rel);
      this.errors = this.errors.filter((e) => e.file !== rel);
      this.files.delete(rel);
    }
    const abs = path.join(this.root, rel);
    if (fs.existsSync(abs)) this.addFile(rel, fs.readFileSync(abs, 'utf8'));
  }

  // Notes on a source file, given its path relative to the root.
  notesOn(sourceRel) {
    const f = this.files.get(`${sourceRel}.red`);
    return f ? f.notes : [];
  }

  redPathFor(sourceRel) {
    return `${sourceRel}.red`;
  }

  // Resolves a link written in `from`. Returns one of
  //   { note }                    another note
  //   { project, source, start, end }  lines of a source file, untracked
  //   { error }
  resolve(target, from) {
    target = target.trim();
    if (target.startsWith('#')) return this.inFile(from.file, target.slice(1));
    const colon = target.indexOf(':');
    if (colon > 0) {
      const head = target.slice(0, colon);
      const rest = target.slice(colon + 1);
      if (SUGAR.includes(head)) return this.bySugar(head, rest);
      const dep = this.named(head);
      if (dep) return dep.resolve(rest, { file: null, project: dep });
    }
    const line = /^(.+?):(\d+)(?:-(\d+))?$/.exec(target);
    if (line && !line[1].includes('#')) {
      const source = line[1];
      if (!fs.existsSync(path.join(this.root, source))) return { error: `no file '${source}' in ${this.name}` };
      return { project: this, source, start: Number(line[2]), end: Number(line[3] || line[2]) };
    }
    let [rel, id] = target.split('#');
    // `./` and `../` are relative to the .red file the link is in.
    if (/^\.\.?\//.test(rel) && from.file) {
      rel = path.posix.normalize(path.posix.join(path.posix.dirname(from.file), rel));
    }
    const red = rel.endsWith('.red') ? rel : this.redPathFor(rel);
    if (!this.files.has(red)) {
      if (!id && fs.existsSync(path.join(this.root, rel))) return { project: this, source: rel, start: 1, end: 1 };
      return { error: `no notes file '${red}' in ${this.name}` };
    }
    if (id) return this.inFile(red, id);
    const notes = this.files.get(red).notes;
    const overview = notes.find((n) => n.id === 'file') || notes[0];
    return overview ? { note: overview } : { error: `'${red}' has no notes` };
  }

  named(name) {
    if (name === this.name) return this;
    return this.deps.get(name) || this.examples.get(name) || null;
  }

  // Whether this project is, or depends on, `other`.
  dependsOn(other) {
    if (other === this) return true;
    return [...this.deps.values()].some((d) => d.dependsOn(other));
  }

  inFile(red, id) {
    const n = this.byKey.get(`${this.name}:${red}#${id}`);
    return n ? { note: n } : { error: `no note '${id}' in ${this.name}:${red}` };
  }

  // `concept:x` and the like: the note with that id and kind, here or in a dependency.
  bySugar(kind, rest) {
    const [dep, id] = rest.includes(':') ? rest.split(':') : [null, rest];
    const start = dep ? this.named(dep) : this;
    if (!start) return { error: `no project '${dep}'` };
    const queue = [start];
    const seen = new Set();
    while (queue.length) {
      const p = queue.shift();
      if (seen.has(p)) continue;
      seen.add(p);
      const n = p.notes.find((x) => x.id === id && x.kinds.includes(kind));
      if (n) return { note: n };
      queue.push(...p.deps.values());
    }
    return { error: `no ${kind} '${id}'` };
  }
}

function* walk(dir, root) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP.has(entry.name)) continue;
      if (abs !== root && fs.existsSync(path.join(abs, 'red.toml'))) continue;
      yield* walk(abs, root);
    } else if (entry.name.endsWith('.red')) {
      yield abs;
    }
  }
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

module.exports = { Workspace, Project, toPosix };
