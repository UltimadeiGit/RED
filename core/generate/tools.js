'use strict';
// What an agent run through the API may do: look around the codebase, write
// RED's own files, check them, and (only if allowed) run commands. Every path
// is confined to the codebase.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { listFiles } = require('./scan');

// RED's own files: the only ones agents may create or change.
function mayWrite(rel) {
  const parts = rel.split('/');
  return rel.endsWith('.red') || parts[parts.length - 1] === 'red.toml' || parts.slice(0, -1).includes('red')
    || rel.startsWith('.red-gen/');
}

function confine(root, p) {
  const abs = path.resolve(root, p || '.');
  const rel = path.relative(root, abs);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error(`${p} is outside the codebase`);
  if (fs.existsSync(abs)) {
    const real = fs.realpathSync(abs);
    const realRel = path.relative(fs.realpathSync(root), real);
    if (realRel.startsWith('..') || path.isAbsolute(realRel)) throw new Error(`${p} leads outside the codebase`);
  }
  return { abs, rel: rel.split(path.sep).join('/') };
}

function tools(root, { allowRun = false, check } = {}) {
  const list = [
    {
      name: 'list_files',
      description: 'List files under a folder of the codebase (paths relative to the codebase root), skipping build output and dependencies.',
      inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'folder, default the root' } }, additionalProperties: false },
      run: ({ path: p }) => {
        const { rel } = confine(root, p);
        const all = listFiles(root).filter((f) => rel === '' || f === rel || f.startsWith(`${rel}/`));
        return all.length ? all.slice(0, 2000).join('\n') + (all.length > 2000 ? `\n... ${all.length - 2000} more` : '') : '(no files)';
      },
    },
    {
      name: 'read_file',
      description: 'Read a text file, with line numbers. Read large files in ranges.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, start_line: { type: 'integer' }, end_line: { type: 'integer' } }, required: ['path'], additionalProperties: false },
      run: ({ path: p, start_line: a = 1, end_line: b }) => {
        const { abs } = confine(root, p);
        const lines = fs.readFileSync(abs, 'utf8').replace(/\r\n?/g, '\n').split('\n');
        const end = Math.min(lines.length, b || a + 1499);
        const out = lines.slice(a - 1, end).map((l, i) => `${String(a + i).padStart(5)}  ${l}`).join('\n');
        return end < lines.length ? `${out}\n... (${lines.length} lines in all; read on from ${end + 1})` : out;
      },
    },
    {
      name: 'search',
      description: 'Search the codebase for a regular expression. Returns file:line: text for each match.',
      inputSchema: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string', description: 'folder or file to search, default all' } }, required: ['pattern'], additionalProperties: false },
      run: ({ pattern, path: p }) => {
        const { rel } = confine(root, p);
        const re = new RegExp(pattern);
        const hits = [];
        for (const f of listFiles(root)) {
          if (rel && f !== rel && !f.startsWith(`${rel}/`)) continue;
          let text;
          try {
            text = fs.readFileSync(path.join(root, f), 'utf8');
          } catch {
            continue;
          }
          text.split('\n').forEach((line, i) => {
            if (hits.length < 300 && re.test(line)) hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 200)}`);
          });
          if (hits.length >= 300) break;
        }
        return hits.length ? hits.join('\n') : '(no matches)';
      },
    },
    {
      name: 'write_file',
      description: 'Create or replace a RED file: a .red file, a red.toml, or a file under a red/ folder. Nothing else may be written.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'], additionalProperties: false },
      run: ({ path: p, content }) => {
        const { abs, rel } = confine(root, p);
        if (!mayWrite(rel)) throw new Error(`only RED's files may be written (*.red, red.toml, red/...), not ${rel}`);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content);
        return `wrote ${rel} (${content.split('\n').length} lines)`;
      },
    },
    {
      name: 'edit_file',
      description: 'Replace one exact, unique piece of text in a RED file (*.red, red.toml, or under red/).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' } }, required: ['path', 'old_text', 'new_text'], additionalProperties: false },
      run: ({ path: p, old_text: before, new_text: after }) => {
        const { abs, rel } = confine(root, p);
        if (!mayWrite(rel)) throw new Error(`only RED's files may be edited, not ${rel}`);
        const text = fs.readFileSync(abs, 'utf8');
        const count = text.split(before).length - 1;
        if (count !== 1) throw new Error(`old_text was found ${count} times; it must be found exactly once`);
        fs.writeFileSync(abs, text.replace(before, () => after));
        return `edited ${rel}`;
      },
    },
  ];
  if (check) {
    list.push({
      name: 'red_check',
      description: "Run RED's checks on the notes written so far: format, anchors, links. Use it before you finish.",
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      run: () => check(),
    });
  }
  if (allowRun) {
    list.push({
      name: 'run_command',
      description: 'Run a shell command in the codebase root (e.g. its tests or a small program), to check a claim by running it. Output is cut to the last 20,000 characters.',
      inputSchema: { type: 'object', properties: { command: { type: 'string' }, timeout_seconds: { type: 'integer' } }, required: ['command'], additionalProperties: false },
      run: ({ command, timeout_seconds: t = 300 }) => {
        const r = spawnSync(command, { cwd: root, shell: true, encoding: 'utf8', timeout: t * 1000, maxBuffer: 64 << 20 });
        const out = `${r.stdout || ''}${r.stderr || ''}`;
        return `exit ${r.status ?? r.signal}\n${out.slice(-20000)}`;
      },
    });
  }
  return list;
}

module.exports = { tools, mayWrite, confine };
