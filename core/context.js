'use strict';
// Chooses what the tutor should know before answering.
//
// The notes are already a map of what relates to what, so no search index or
// second model is needed. Start from the notes at the learner's cursor (or the
// note they asked about), walk the links outwards, and keep the closest and most
// useful notes until a budget is spent. The result is in two parts:
//   system   the same for every question in a project, so it can be cached
//   context  this question's place, notes and learner

const fs = require('fs');
const path = require('path');
const { Workspace, toPosix } = require('./project');
const { graph, anchorState, sourceText } = require('./check');
const { Learner, readProfile } = require('./learner');

const PROMPTS = path.join(__dirname, '..', 'prompts');
const WEIGHT = {
  overview: 1, concept: 0.95, purpose: 0.9, rationale: 0.9, pitfall: 0.85, invariant: 0.85,
  usage: 0.8, runtime: 0.8, subgoals: 0.7, path: 0.5, step: 0.6, activity: 0.7, demo: 0.4,
};
const BUDGET = 60_000; // characters of notes and code, about 15k tokens
const SOURCE_AROUND = 30;

function projectFor(ws, file) {
  const root = Workspace.findRoot(file);
  if (!root) return null;
  return ws.load(root);
}

function notesAt(project, rel, line) {
  const notes = project.notesOn(rel);
  const here = [];
  for (const n of notes) {
    const st = n.anchor && !n.anchor.whole ? anchorState(n) : null;
    if (st && st.start <= line && line <= st.end) here.push(n);
  }
  // The innermost first: the smallest range that holds the line.
  here.sort((a, b) => (a.state?.end - a.state?.start) - (b.state?.end - b.state?.start));
  const overview = notes.find((n) => n.anchor && n.anchor.whole) || notes.find((n) => n.id === 'file');
  return { here, overview };
}

// Notes within a few links of the seeds, best first.
function neighbourhood(project, seeds, depth = 2) {
  const g = graph(project);
  const score = new Map();
  let frontier = seeds.map((n) => n.key);
  frontier.forEach((k) => score.set(k, 10));
  for (let d = 1; d <= depth; d++) {
    const next = [];
    for (const k of frontier) {
      for (const m of g.edges.get(k) || []) {
        if (score.has(m)) continue;
        const note = g.notes.find((n) => n.key === m);
        const w = Math.max(0.3, ...note.kinds.map((kind) => WEIGHT[kind] || 0.5));
        score.set(m, w / (1 + d));
        next.push(m);
      }
    }
    frontier = next;
  }
  const byKey = new Map(g.notes.map((n) => [n.key, n]));
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => byKey.get(k));
}

function renderNote(note, learner) {
  const lines = [`### ${note.key} [${note.kinds.join(' ')}]`];
  if (note.source && note.anchor && !note.anchor.whole) {
    const st = note.state || anchorState(note);
    lines.push(`On ${note.project.name}/${note.source} lines ${st?.start}-${st?.end}${st && st.status !== 'ok' ? ` (status: ${st.status}; the code may have changed since the note was written)` : ''}`);
  }
  lines.push(note.parts.main);
  for (const [name, text] of Object.entries(note.parts)) {
    if (name === 'main' || name === 'config') continue;
    if (name === 'answer' && note.kinds.includes('activity')) {
      const done = learner && learner.hasAttempted(note.key);
      lines.push(done
        ? `#### answer (the learner has attempted this; you may discuss it)\n${text}`
        : `#### answer (FOR THE TUTOR ONLY: the learner has NOT attempted this yet, so do not reveal it)\n${text}`);
    } else {
      lines.push(`#### ${name}\n${text}`);
    }
  }
  return lines.join('\n');
}

function excerpt(note, max = 40) {
  const text = sourceText(note);
  if (!text || !note.anchor || note.anchor.whole) return null;
  const st = note.state || anchorState(note);
  if (!st || !st.start) return null;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const end = Math.min(st.end, st.start + max - 1);
  const body = lines.slice(st.start - 1, end).map((l, i) => `${String(st.start + i).padStart(4)}  ${l}`).join('\n');
  return `\`\`\`\n${body}${end < st.end ? '\n      ...' : ''}\n\`\`\``;
}

function stableSystem(project) {
  const rules = fs.readFileSync(path.join(PROMPTS, 'tutor.md'), 'utf8');
  const parts = [rules, `\n# The project: ${project.config.title || project.name}\n`];
  const projects = [project, ...project.deps.values()];
  for (const p of projects) {
    for (const rel of [].concat((p.config.tutor || {}).overview || [])) {
      const abs = path.join(p.root, rel);
      if (fs.existsSync(abs)) parts.push(`## ${p.name}/${rel}\n${fs.readFileSync(abs, 'utf8').slice(0, 12_000)}`);
    }
  }
  parts.push('\n# Concepts in these projects (ask for any of them by link)');
  for (const p of projects) {
    for (const n of p.notes.filter((x) => x.kinds.includes('concept'))) {
      parts.push(`- [[${p.name}:concept:${n.id}]]: ${firstSentence(n.parts.main)}`);
    }
  }
  const paths = projects.flatMap((p) => p.notes.filter((x) => x.kinds.includes('path')));
  for (const pathNote of paths) {
    parts.push(`\n# Learning path ${pathNote.key}\n${pathNote.parts.main}\nSteps:`);
    for (const s of pathNote.project.files.get(pathNote.file).notes.filter((x) => x.kinds.includes('step'))) {
      parts.push(`- ${s.key}: ${firstSentence(s.parts.main)}`);
    }
  }
  return parts.join('\n');
}

function firstSentence(text) {
  const t = text.replace(/\s+/g, ' ').trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  return (m ? m[1] : t).slice(0, 240);
}

// `at`: { file, line } or { noteKey }. `question` is optional.
function buildContext(ws, { file, line = 1, noteKey, question = '', selection = '' }) {
  let project;
  let seeds = [];
  let location = '';
  if (noteKey) {
    const note = ws.note(noteKey);
    if (!note) throw new Error(`no note ${noteKey}`);
    project = note.project;
    seeds = [note];
    location = `The learner is looking at the note ${note.key}.`;
  } else {
    project = projectFor(ws, file);
    if (!project) throw new Error(`${file} is not in a RED project`);
    const rel = toPosix(path.relative(project.root, file));
    const { here, overview } = notesAt(project, rel, line);
    seeds = [...here, ...(overview ? [overview] : [])];
    location = `The learner's cursor is in ${project.name}/${rel} at line ${line}.`;
    if (fs.existsSync(file)) {
      const lines = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').split('\n');
      const from = Math.max(1, line - SOURCE_AROUND);
      const to = Math.min(lines.length, line + SOURCE_AROUND);
      const body = lines.slice(from - 1, to)
        .map((l, i) => `${from + i === line ? '>' : ' '}${String(from + i).padStart(4)}  ${l}`).join('\n');
      location += `\nThe code around it (the cursor's line is marked >):\n\`\`\`\n${body}\n\`\`\``;
    }
  }
  const learner = new Learner(project.name);
  const chosen = [];
  let spent = 0;
  for (const note of neighbourhood(project, seeds)) {
    const text = renderNote(note, learner);
    const code = seeds.includes(note) ? excerpt(note) : null;
    const cost = text.length + (code ? code.length : 0);
    if (spent + cost > BUDGET && chosen.length >= seeds.length) continue;
    chosen.push({ note, text: code ? `${text}\nThe code:\n${code}` : text });
    spent += cost;
    if (spent > BUDGET) break;
  }
  const profile = readProfile().trim();
  const context = [
    '# About the learner',
    profile || '(No profile written yet. Ask about their background if it would help.)',
    learner.summary() || '(No activity recorded yet.)',
    '\n# Where they are',
    location,
    selection ? `\nThey selected:\n\`\`\`\n${selection}\n\`\`\`` : '',
    '\n# Notes nearby, closest first',
    ...chosen.map((c) => c.text),
  ].filter(Boolean).join('\n');
  return {
    project,
    system: stableSystem(project),
    context,
    question,
    notes: chosen.map((c) => c.note.key),
  };
}

module.exports = { buildContext, notesAt, neighbourhood, stableSystem };
