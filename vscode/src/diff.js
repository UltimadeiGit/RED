'use strict';
// What a learner changed in a sandbox, as a unified diff against the original.
// Written here rather than calling `diff`, which Windows doesn't have.

const fs = require('fs');
const path = require('path');

// Files RED itself rewrites when making a sandbox.
const IGNORE = new Set(['Cargo.toml', 'Cargo.lock', 'red.toml', '.red-sandbox.json']);
const SKIP_DIRS = new Set(['target', '.git', 'node_modules']);

function diffProject(original, sandbox) {
  const out = [];
  for (const rel of files(sandbox, sandbox)) {
    if (IGNORE.has(rel) || rel.endsWith('.red')) continue;
    const a = path.join(original, rel);
    const before = fs.existsSync(a) ? fs.readFileSync(a, 'utf8') : '';
    const after = fs.readFileSync(path.join(sandbox, rel), 'utf8');
    if (before.replace(/\r\n/g, '\n') === after.replace(/\r\n/g, '\n')) continue;
    out.push(unified(rel, before, after));
  }
  return out.join('\n');
}

function* files(dir, root) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) yield* files(abs, root);
    } else {
      yield path.relative(root, abs).split(path.sep).join('/');
    }
  }
}

function unified(name, before, after, context = 3) {
  const a = before.replace(/\r\n/g, '\n').split('\n');
  const b = after.replace(/\r\n/g, '\n').split('\n');
  // Longest common subsequence, fine for files of a few thousand lines.
  const n = a.length;
  const m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) ops.push([' ', a[i++], j++]);
    else if (j < m && (i === n || lcs[i][j + 1] >= lcs[i + 1][j])) ops.push(['+', b[j++]]);
    else ops.push(['-', a[i++]]);
  }
  const lines = [`--- a/${name}`, `+++ b/${name}`];
  const changed = ops.map((o, k) => (o[0] !== ' ' ? k : -1)).filter((k) => k >= 0);
  let k = 0;
  while (k < changed.length) {
    let start = Math.max(0, changed[k] - context);
    let end = changed[k];
    while (k + 1 < changed.length && changed[k + 1] - end <= context * 2) end = changed[++k];
    end = Math.min(ops.length - 1, end + context);
    lines.push('@@');
    for (let x = start; x <= end; x++) lines.push(ops[x][0] + ops[x][1]);
    k++;
  }
  return lines.join('\n');
}

module.exports = { diffProject, unified };
