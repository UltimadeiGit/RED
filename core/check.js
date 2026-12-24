'use strict';
// What `red check` reports, and what `red fix` and `red ack` change.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { resolve } = require('./anchor');
const { setMeta } = require('./format');

const KINDS = new Set([
  // What a note says about its code (after Schulte's block model: what the text
  // is, what happens when it runs, and what it is for).
  'overview', 'purpose', 'runtime', 'rationale', 'invariant', 'usage', 'pitfall', 'subgoals',
  // Notes not tied to code.
  'concept', 'path', 'step', 'demo', 'activity',
  // Kinds of activity.
  'predict', 'trace', 'investigate', 'modify', 'make', 'parsons', 'explain',
]);

function sourceText(note) {
  if (!note.source) return null;
  const abs = path.join(note.project.root, note.source);
  return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
}

function anchorState(note) {
  if (!note.anchor) return null;
  if (!note.source) return { status: 'lost', reason: 'there is no source file beside this .red file' };
  return resolve(note.anchor, sourceText(note));
}

// Notes linked from `note` that are tied to code: if their code is reviewed and
// changes, this note may need another look too.
function upstream(note) {
  const found = new Map();
  for (const link of note.links) {
    const r = note.project.resolve(link.target, note);
    if (r.note && r.note !== note && r.note.anchor && !r.note.anchor.whole && r.note.file !== note.file
        && note.project.dependsOn(r.note.project)) {
      found.set(r.note.key, r.note);
    }
  }
  return [...found.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
}

function upHash(note) {
  const ups = upstream(note);
  if (!ups.length) return null;
  const text = ups.map((n) => `${n.key}=${n.meta.hash || ''}`).join('\n');
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 8);
}

function check(project, { deep = true } = {}) {
  const issues = [];
  const add = (severity, code, note, message, extra = {}) =>
    issues.push({
      severity, code, message, project: project.name, root: project.root,
      key: note ? note.key : null, file: note ? note.file : extra.file, line: note ? note.line : extra.line,
      ...extra,
    });
  for (const e of project.errors) add('error', 'parse', null, e.message, { file: e.file, line: e.line });

  for (const note of project.notes) {
    for (const k of note.kinds) if (!KINDS.has(k)) add('warning', 'kind', note, `unknown kind '${k}'`);
    if (!note.kinds.length) add('warning', 'kind', note, 'no kind given');

    const state = anchorState(note);
    if (state) {
      note.state = state;
      const where = `${note.source}:${state.start ?? '?'}`;
      if (state.status === 'moved') add('error', 'moved', note, `code moved to ${where}; \`red fix\` updates it`, { fixable: true });
      else if (state.status === 'new') add('error', 'unstamped', note, 'no hash recorded yet; `red fix` records one', { fixable: true });
      else if (state.status === 'lost') add('error', 'lost', note, `code not found: ${state.reason}`);
      else if (state.status === 'changed') {
        if (note.anchor.whole) {
          add('warning', 'file-changed', note, `${note.source} changed outside the annotated parts. Check this overview, and whether new code needs notes, then \`red ack\``);
        } else {
          add('error', 'changed', note, `the code at ${where} was edited. Review this note, then \`red ack ${note.key}\``);
        }
      }
      if (state.warning) add('warning', 'sym', note, state.warning);
    }

    for (const link of note.links) {
      const r = project.resolve(link.target, note);
      if (r.error) add('error', 'link', note, `broken link [[${link.target}]]: ${r.error}`);
      else if (r.source && /:\d/.test(link.target)) {
        add('warning', 'line-link', note, `[[${link.target}]] points at lines, which are not kept up to date. Link to a note instead`);
      }
      if (link.where === 'ask' && r.note && !r.note.kinds.includes('activity')) {
        add('error', 'ask', note, `ask: ${link.target} is not an activity`);
      }
    }

    const up = upHash(note);
    if (up && note.meta.up && note.meta.up !== up) {
      const names = upstream(note).map((n) => n.key).join(', ');
      add('error', 'upstream', note, `a note this one links to was reviewed after a code change (${names}). Check this still holds, then \`red ack ${note.key}\``);
    } else if (up && !note.meta.up) {
      add('error', 'unstamped', note, 'links not recorded yet; `red fix` records them', { fixable: true });
    }
  }

  for (const [rel, f] of project.files) {
    if (f.source && f.notes.length && !f.notes.some((n) => n.anchor && n.anchor.whole)) {
      add('warning', 'no-overview', null, `${rel} has no \`at: file\` note, so changes outside its notes go unnoticed`, { file: rel, line: 1 });
    }
  }

  if (deep) issues.push(...connectivity(project));
  return issues;
}

// Every note should be reachable from every other, across this project and what
// it depends on, so that a learner can always find their way. Notes in the same
// file count as joined through the file's overview.
function graph(project) {
  const projects = new Set();
  const visit = (p) => {
    if (projects.has(p)) return;
    projects.add(p);
    p.deps.forEach(visit);
    p.examples.forEach(visit);
  };
  visit(project);
  const notes = [...projects].flatMap((p) => p.notes);
  const edges = new Map(notes.map((n) => [n.key, new Set()]));
  const explicit = new Map(notes.map((n) => [n.key, 0]));
  const join = (a, b) => {
    if (!edges.has(a.key) || !edges.has(b.key)) return;
    edges.get(a.key).add(b.key);
    edges.get(b.key).add(a.key);
  };
  for (const n of notes) {
    for (const link of n.links) {
      const r = n.project.resolve(link.target, n);
      if (r.note && r.note !== n) {
        join(n, r.note);
        explicit.set(n.key, explicit.get(n.key) + 1);
        if (explicit.has(r.note.key)) explicit.set(r.note.key, explicit.get(r.note.key) + 1);
      }
    }
  }
  for (const p of projects) {
    for (const f of p.files.values()) {
      const head = f.notes.find((n) => n.id === 'file') || f.notes[0];
      for (const n of f.notes) if (head && n !== head) join(head, n);
    }
  }
  return { notes, edges, explicit };
}

function components(g) {
  const seen = new Set();
  const out = [];
  for (const n of g.notes) {
    if (seen.has(n.key)) continue;
    const group = [];
    const stack = [n.key];
    seen.add(n.key);
    while (stack.length) {
      const k = stack.pop();
      group.push(k);
      for (const m of g.edges.get(k)) if (!seen.has(m)) (seen.add(m), stack.push(m));
    }
    out.push(group);
  }
  return out.sort((a, b) => b.length - a.length);
}

function connectivity(project) {
  const g = graph(project);
  const issues = [];
  const parts = components(g);
  // Without its examples, a project may lack the very links that join its notes.
  // Its own check, which has them, is the one to judge.
  const partial = (p) => Object.keys(p.config.examples || {}).some((name) => p.lacksExample(name));
  const byKey = new Map(g.notes.map((n) => [n.key, n]));
  for (const group of parts.slice(1)) {
    if (group.every((k) => partial(byKey.get(k).project))) continue;
    const first = g.notes.find((n) => n.key === group[0]);
    issues.push({
      severity: 'error', code: 'island', project: first.project.name, root: first.project.root, key: first.key, file: first.file, line: first.line,
      message: `${group.length} note(s) cannot be reached from the rest: ${group.slice(0, 5).join(', ')}${group.length > 5 ? ', ...' : ''}`,
    });
  }
  for (const n of partial(project) ? [] : project.notes) {
    if (g.explicit.get(n.key) === 0 && !(n.anchor && n.anchor.whole)) {
      issues.push({
        severity: 'warning', code: 'orphan', project: project.name, root: project.root, key: n.key, file: n.file, line: n.line,
        message: 'nothing links here and this links nowhere, other than through its file',
      });
    }
  }
  return issues;
}

function writeMeta(note, changes) {
  const abs = path.join(note.project.root, note.file);
  const text = fs.readFileSync(abs, 'utf8');
  fs.writeFileSync(abs, setMeta(text, note.id, changes));
}

function atText(state, anchor) {
  if (anchor.whole) return 'file';
  return state.start === state.end ? String(state.start) : `${state.start}-${state.end}`;
}

// Applies every change that needs no judgement: moved code, and hashes not yet
// recorded. Returns the keys of the notes changed.
function fix(project) {
  const changed = [];
  // Anchors first, so that link hashes are worked out from the new ones.
  for (const note of project.notes) {
    const state = anchorState(note);
    if (state && (state.status === 'moved' || state.status === 'new')) {
      writeMeta(note, { at: atText(state, note.anchor), hash: state.hash });
      changed.push(note.key);
    }
  }
  if (changed.length) project.workspace.projects.forEach((p) => p.read());
  for (const note of project.notes) {
    const up = upHash(note);
    if (up && !note.meta.up) {
      writeMeta(note, { up });
      changed.push(note.key);
    }
  }
  if (changed.length) project.workspace.projects.forEach((p) => p.read());
  return [...new Set(changed)];
}

// Moves a note on edited code to where that code is now. It stays flagged.
function reanchor(note) {
  const state = anchorState(note);
  if (state && state.status === 'changed') writeMeta(note, { at: atText(state, note.anchor) });
}

// Records that a note has been reviewed against its code as it now is.
function ack(note) {
  const changes = {};
  const state = anchorState(note);
  if (state && state.status !== 'lost') {
    changes.at = atText(state, note.anchor);
    changes.hash = state.hash;
  }
  writeMeta(note, changes);
  note.project.read();
  const fresh = note.project.byKey.get(note.key);
  const up = upHash(fresh);
  writeMeta(fresh, { up: up || null });
  note.project.read();
  return state;
}

module.exports = { check, fix, ack, reanchor, graph, components, anchorState, upstream, KINDS, sourceText };
