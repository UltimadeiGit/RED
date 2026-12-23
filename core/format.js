'use strict';
// Reading and writing .red files.
//
// A .red file is Markdown. Each note starts with `## <id>`, followed at once by
// `key: value` lines (its metadata) up to the first blank line, then its body.
// Inside a body, `### <name>` starts a named part (answer, deeper, hints, ...).
// Anything before the first note is the file's preamble and is kept as written.

const NOTE = /^## +([A-Za-z0-9_.-]+) *$/;
const META = /^([a-z][a-z-]*): *(.*)$/;
const PART = /^### +(.+?) *$/;
const LINK = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;

function parse(text, file = '') {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const notes = [];
  const preamble = [];
  let note = null;
  let inMeta = false;
  let fence = false;
  lines.forEach((line, i) => {
    if (/^```/.test(line)) fence = !fence;
    const start = !fence && NOTE.exec(line);
    if (start) {
      note = { id: start[1], line: i + 1, meta: {}, metaOrder: [], bodyLines: [] };
      notes.push(note);
      inMeta = true;
      return;
    }
    if (!note) {
      preamble.push(line);
      return;
    }
    if (inMeta) {
      const m = META.exec(line);
      if (m) {
        if (!(m[1] in note.meta)) note.metaOrder.push(m[1]);
        note.meta[m[1]] = m[2].trim();
        return;
      }
      inMeta = false;
      if (line.trim() === '') return;
    }
    note.bodyLines.push(line);
  });
  for (const n of notes) finish(n, file);
  const ids = new Set();
  const errors = [];
  for (const n of notes) {
    if (ids.has(n.id)) errors.push({ file, line: n.line, message: `note '${n.id}' is defined twice` });
    ids.add(n.id);
  }
  return { file, preamble: preamble.join('\n'), notes, errors };
}

function finish(note, file) {
  while (note.bodyLines.length && note.bodyLines[note.bodyLines.length - 1].trim() === '') {
    note.bodyLines.pop();
  }
  note.body = note.bodyLines.join('\n');
  delete note.bodyLines;
  note.file = file;
  note.kinds = (note.meta.kind || '').split(/[\s,]+/).filter(Boolean);
  note.concepts = (note.meta.concepts || '').split(/[\s,]+/).filter(Boolean);
  note.anchor = parseAnchor(note.meta);
  note.parts = splitParts(note.body);
  note.links = findLinks(note);
}

// `at: 12-30`, `at: 7`, or `at: file`. Notes without `at` are not tied to code.
function parseAnchor(meta) {
  if (!meta.at) return null;
  if (meta.at === 'file') return { whole: true, hash: meta.hash || null };
  const m = /^(\d+)(?:-(\d+))?$/.exec(meta.at);
  if (!m) return { invalid: meta.at };
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : start;
  return { start, end, sym: meta.sym || null, hash: meta.hash || null };
}

function splitParts(body) {
  const parts = { main: [] };
  let current = 'main';
  let fence = false;
  for (const line of body.split('\n')) {
    if (/^```/.test(line)) fence = !fence;
    const m = !fence && PART.exec(line);
    if (m) {
      current = m[1].toLowerCase();
      parts[current] = [];
      continue;
    }
    parts[current].push(line);
  }
  const out = {};
  for (const [k, v] of Object.entries(parts)) out[k] = v.join('\n').trim();
  return out;
}

// Links in the body and in metadata that names other notes.
const LINKING_META = ['about', 'ask', 'demo', 'visit', 'next', 'see', 'needs'];
function findLinks(note) {
  const links = [];
  const add = (text, where) => {
    for (const m of text.matchAll(LINK)) {
      links.push({ target: m[1].trim(), label: m[2] ? m[2].trim() : null, where });
    }
  };
  add(note.body, 'body');
  for (const key of LINKING_META) {
    if (!note.meta[key]) continue;
    const value = note.meta[key];
    if (value.includes('[[')) add(value, key);
    else for (const t of value.split(/\s+/).filter(Boolean)) links.push({ target: t, label: null, where: key });
  }
  for (const c of note.concepts) links.push({ target: `concept:${c}`, label: null, where: 'concepts' });
  return links;
}

// Writes back a note's metadata, leaving everything else as it was.
function setMeta(text, id, changes) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^```/.test(lines[i])) fence = !fence;
    const m = !fence && NOTE.exec(lines[i]);
    if (!m || m[1] !== id) continue;
    let j = i + 1;
    const seen = new Set();
    while (j < lines.length && META.test(lines[j])) {
      const key = META.exec(lines[j])[1];
      if (key in changes) {
        seen.add(key);
        if (changes[key] === null) {
          lines.splice(j, 1);
          continue;
        }
        lines[j] = `${key}: ${changes[key]}`;
      }
      j++;
    }
    const fresh = Object.entries(changes).filter(([k, v]) => !seen.has(k) && v !== null);
    lines.splice(j, 0, ...fresh.map(([k, v]) => `${k}: ${v}`));
    return lines.join(eol);
  }
  throw new Error(`no note '${id}'`);
}

module.exports = { parse, setMeta, LINK, parseAnchor };
