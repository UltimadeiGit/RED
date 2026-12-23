'use strict';
// The source files of a codebase worth considering for notes.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SKIP_DIRS = new Set(['.git', 'node_modules', 'target', 'dist', 'build', 'out', 'vendor', 'third_party',
  '.venv', 'venv', '__pycache__', '.red-gen', '.idea', '.vscode', 'coverage', '.next', 'bin', 'obj']);
const SKIP_FILES = /(\.lock|-lock\.json|\.min\.(js|css)|\.map|\.svg|\.png|\.jpe?g|\.gif|\.ico|\.webp|\.pdf|\.zip|\.gz|\.tgz|\.exe|\.dll|\.so|\.dylib|\.a|\.o|\.class|\.jar|\.wasm|\.ttf|\.otf|\.woff2?|\.mp[34]|\.wav|\.ogg|\.red|\.vsix|\.sample|\.snap)$/i;
const DOCS = /\.(md|rst|txt|adoc)$/i;

function listFiles(root) {
  let rels = null;
  try {
    const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
    rels = out.split('\n').filter(Boolean);
  } catch {
    rels = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) {
          if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(path.join(dir, e.name));
        } else rels.push(path.relative(root, path.join(dir, e.name)).split(path.sep).join('/'));
      }
    };
    walk(root);
  }
  return rels.filter((r) => !r.split('/').some((part) => SKIP_DIRS.has(part)) && !SKIP_FILES.test(r) && !path.basename(r).startsWith('.'));
}

// Source files with line counts; documentation separately.
function scan(root) {
  const source = [];
  const docs = [];
  for (const rel of listFiles(root)) {
    const abs = path.join(root, rel);
    let text;
    try {
      const stat = fs.statSync(abs);
      if (!stat.isFile() || stat.size > 2_000_000) continue;
      text = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    if (text.includes('\u0000')) continue;
    const lines = text.split('\n').length;
    (DOCS.test(rel) ? docs : source).push({ path: rel, lines });
  }
  return { source, docs };
}

// The listing given to the planner: every file, unless there are too many, in
// which case the smallest are summarised by folder.
function listing(files, max = 600) {
  if (files.length <= max) return files.map((f) => `${f.path}  (${f.lines})`).join('\n');
  const keep = [...files].sort((a, b) => b.lines - a.lines).slice(0, max);
  const kept = new Set(keep.map((f) => f.path));
  const rest = new Map();
  for (const f of files) {
    if (kept.has(f.path)) continue;
    const dir = path.posix.dirname(f.path);
    rest.set(dir, (rest.get(dir) || 0) + 1);
  }
  return [...keep.sort((a, b) => (a.path < b.path ? -1 : 1)).map((f) => `${f.path}  (${f.lines})`),
    ...[...rest].map(([dir, n]) => `${dir}/  (${n} smaller files not listed)`)].join('\n');
}

module.exports = { scan, listing, listFiles };
