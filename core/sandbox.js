'use strict';
// Sandboxes: a copy of a project to change freely during an activity, without
// touching the real one. Kept under ~/.red/sandboxes, one per activity.
//
// For Cargo projects (`[sandbox] kind = "cargo"` in red.toml) the copy is made
// into a workspace of its own that builds against its dependencies where they are:
// `workspace = true` entries are filled in from the real workspace, relative
// paths made absolute, and the real Cargo.lock copied so versions match. Builds
// share one target folder, so only the copied crate itself is compiled again.

const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = process.env.RED_HOME || path.join(os.homedir(), '.red');
const SKIP = new Set(['target', '.git', 'node_modules']);

function sandboxDir(project, activity) {
  return path.join(HOME, 'sandboxes', project.name, activity);
}

function makeSandbox(project, activity, { fresh = false } = {}) {
  if (!activity || !/^[\w.-]+$/.test(activity)) throw new Error(`not an activity name: '${activity}'`);
  const dir = sandboxDir(project, activity);
  if (fs.existsSync(dir) && !fresh) return dir;
  fs.rmSync(dir, { recursive: true, force: true });
  copy(project.root, dir);
  fixRedToml(project, dir);
  const kind = (project.config.sandbox || {}).kind;
  if (kind === 'cargo') cargo(project, dir);
  fs.writeFileSync(path.join(dir, '.red-sandbox.json'), JSON.stringify({
    project: project.name, activity, from: project.root, made: new Date().toISOString(),
  }, null, 2));
  return dir;
}

// The environment to build and run in a sandbox with.
function sandboxEnv(project) {
  const env = { ...process.env };
  const sb = project.config.sandbox || {};
  if (sb.kind === 'cargo') {
    const ws = path.resolve(project.root, sb.workspace || '.');
    env.CARGO_TARGET_DIR = path.join(ws, 'target', 'red-sandbox');
  }
  return env;
}

function copy(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (e.isDirectory()) copy(a, b);
    else fs.copyFileSync(a, b);
  }
}

// Dependencies named by relative path must still be found from the copy.
function fixRedToml(project, dir) {
  const file = path.join(dir, 'red.toml');
  if (!fs.existsSync(file)) return;
  let section = '';
  const out = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((line) => {
    const head = /^\s*\[([^\]]+)\]/.exec(line);
    if (head) section = head[1];
    const kv = /^(\s*[\w-]+\s*=\s*)"([^"]+)"(.*)$/.exec(line);
    if (kv && (section === 'depends' || section === 'examples' || (section === 'sandbox' && /workspace/.test(kv[1])))) {
      return `${kv[1]}${JSON.stringify(path.resolve(project.root, kv[2]))}${kv[3]}`;
    }
    return line;
  });
  fs.writeFileSync(file, out.join('\n'));
}

function cargo(project, dir) {
  const ws = path.resolve(project.root, (project.config.sandbox || {}).workspace || '.');
  const rootToml = fs.readFileSync(path.join(ws, 'Cargo.toml'), 'utf8');
  const inherited = { 'workspace.package': {}, 'workspace.dependencies': {} };
  let section = '';
  for (const line of rootToml.split(/\r?\n/)) {
    const head = /^\s*\[([^\]]+)\]/.exec(line);
    if (head) section = head[1].trim();
    const kv = /^\s*([\w-]+)\s*=\s*(.+?)\s*$/.exec(line);
    if (kv && inherited[section]) inherited[section][kv[1]] = kv[2];
  }
  const manifest = path.join(dir, 'Cargo.toml');
  const eol = fs.readFileSync(manifest, 'utf8').includes('\r\n') ? '\r\n' : '\n';
  section = '';
  const lines = fs.readFileSync(manifest, 'utf8').split(/\r?\n/).map((line) => {
    const head = /^\s*\[([^\]]+)\]/.exec(line);
    if (head) section = head[1].trim();
    const ws1 = /^(\s*)([\w-]+)\.workspace\s*=\s*true\s*$/.exec(line);
    if (ws1) {
      const from = section === 'package' ? 'workspace.package' : 'workspace.dependencies';
      const value = inherited[from][ws1[2]];
      if (!value) throw new Error(`${ws1[2]} is not in the workspace's [${from}]`);
      return `${ws1[1]}${ws1[2]} = ${value}`;
    }
    const ws2 = /^(\s*)([\w-]+)\s*=\s*\{\s*workspace\s*=\s*true\s*(,?.*)\}\s*$/.exec(line);
    if (ws2) {
      const value = inherited['workspace.dependencies'][ws2[2]];
      if (!value) throw new Error(`${ws2[2]} is not in the workspace's dependencies`);
      return `${ws2[1]}${ws2[2]} = ${value}`;
    }
    // Dependencies by path point back at the real workspace; targets' own
    // paths ([[bin]] and the like) stay inside the copy.
    if (!section.includes('dependencies')) return line;
    return line.replace(/path\s*=\s*"([^"]+)"/g, (m, p) =>
      `path = ${JSON.stringify(path.resolve(project.root, p).split(path.sep).join('/'))}`);
  });
  lines.push('', '# Made by RED: this copy is a workspace of its own.', '[workspace]', '');
  fs.writeFileSync(manifest, lines.join(eol));
  const lock = path.join(ws, 'Cargo.lock');
  if (fs.existsSync(lock)) fs.copyFileSync(lock, path.join(dir, 'Cargo.lock'));
}

function listSandboxes() {
  const root = path.join(HOME, 'sandboxes');
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root).flatMap((p) =>
    fs.readdirSync(path.join(root, p)).map((a) => ({ project: p, activity: a, dir: path.join(root, p, a) })));
}

module.exports = { makeSandbox, sandboxDir, sandboxEnv, listSandboxes, HOME };
