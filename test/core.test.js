'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolve, hashLines } = require('../core/anchor');
const { parse, setMeta } = require('../core/format');
const { Workspace } = require('../core/project');
const { check, fix, ack } = require('../core/check');
const { makeSandbox } = require('../core/sandbox');

const SRC = ['fn a() {', '    one();', '}', '', 'fn b() {', '    two();', '}'];
const anchorB = { start: 5, end: 7, sym: 'fn b', hash: hashLines(SRC.slice(4, 7)) };

test('unchanged code is ok', () => {
  assert.strictEqual(resolve(anchorB, SRC.join('\n')).status, 'ok');
});

test('CRLF and reindenting are not changes', () => {
  const text = SRC.map((l) => l.replace(/^ {4}/, '\t')).join('\r\n');
  assert.strictEqual(resolve(anchorB, text).status, 'ok');
});

test('lines added above move the note', () => {
  const r = resolve(anchorB, ['// hi', '// there', ...SRC].join('\n'));
  assert.deepStrictEqual([r.status, r.start, r.end], ['moved', 7, 9]);
});

test('reflowed code is found and is not a change', () => {
  const text = [...SRC.slice(0, 4), 'fn b() { two(); }'].join('\n');
  const r = resolve(anchorB, text);
  assert.deepStrictEqual([r.status, r.start, r.end], ['moved', 5, 5]);
});

test('an edited body is a change, found again by its symbol', () => {
  const text = ['// new', ...SRC.slice(0, 5), '    three();', '}'].join('\n');
  const r = resolve(anchorB, text);
  assert.deepStrictEqual([r.status, r.start], ['changed', 6]);
});

test('deleted code is lost', () => {
  assert.strictEqual(resolve(anchorB, SRC.slice(0, 3).join('\n')).status, 'lost');
});

test('parsing notes, parts and links', () => {
  const f = parse([
    'Preamble.', '', '## lease', 'at: 3-5', 'kind: purpose runtime', 'concepts: at-least-once',
    '', 'Body with [[#other|a link]] and [[core:concept:queue]].', '', '### answer', 'Secret.',
    '', '## other', 'kind: concept', '', '```', '## not a note', '```',
  ].join('\n'));
  assert.strictEqual(f.notes.length, 2);
  const [s, o] = f.notes;
  assert.deepStrictEqual(s.kinds, ['purpose', 'runtime']);
  assert.strictEqual(s.parts.answer, 'Secret.');
  assert.deepStrictEqual(s.links.map((l) => l.target), ['#other', 'core:concept:queue', 'concept:at-least-once']);
  assert.match(o.body, /## not a note/);
});

test('setMeta changes only metadata and keeps line endings', () => {
  const text = '## a\r\nat: 1\r\nkind: x\r\n\r\nbody\r\n';
  const out = setMeta(text, 'a', { at: '2-3', hash: 'abc' });
  assert.strictEqual(out, '## a\r\nat: 2-3\r\nkind: x\r\nhash: abc\r\n\r\nbody\r\n');
});

function tempProjects() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'red-'));
  const libDir = path.join(dir, 'lib');
  const app = path.join(libDir, 'app');
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(libDir, 'red.toml'), 'name = "lib"\n');
  fs.writeFileSync(path.join(libDir, 'lib.rs'), SRC.join('\n'));
  fs.writeFileSync(path.join(libDir, 'lib.rs.red'), [
    '## file', 'at: file', 'kind: overview', '', 'Two functions. See [[#b]].', '',
    '## b', 'at: 5-7', 'sym: fn b', 'kind: purpose', '', 'Calls two. A [[concept:calling]].', '',
  ].join('\n'));
  fs.writeFileSync(path.join(libDir, 'concepts.red'), '## calling\nkind: concept\n\nCalling things.\n');
  fs.writeFileSync(path.join(app, 'red.toml'), 'name = "app"\n[depends]\nlib = ".."\n');
  fs.writeFileSync(path.join(app, 'main.rs'), 'fn main() {\n    b();\n}\n');
  fs.writeFileSync(path.join(app, 'main.rs.red'), [
    '## file', 'at: file', 'kind: overview', '', 'Starts by calling [[lib:lib.rs#b]].', '',
  ].join('\n'));
  return { libDir, app };
}

test('a project and its dependency: fix, drift, ack and upstream changes', () => {
  const { libDir, app } = tempProjects();
  let ws = new Workspace();
  let p = ws.load(app);
  assert.ok(check(p).some((i) => i.code === 'unstamped'));
  fix(ws.load(libDir));
  fix(p);
  assert.deepStrictEqual(check(p).filter((i) => i.severity === 'error'), []);

  // Lines added above: fixable without review.
  fs.writeFileSync(path.join(libDir, 'lib.rs'), ['// note', ...SRC].join('\n'));
  ws = new Workspace();
  p = ws.load(app);
  const lib = p.deps.get('lib');
  assert.deepStrictEqual(check(lib).filter((i) => i.severity === 'error').map((i) => i.code), ['moved']);
  fix(lib);
  assert.strictEqual(check(lib).filter((i) => i.severity === 'error').length, 0);

  // The body of b changes: the library note must be reviewed, and once it has
  // been, the app's note that links to it must be too.
  fs.writeFileSync(path.join(libDir, 'lib.rs'), ['// note', ...SRC.slice(0, 5), '    three();', '}'].join('\n'));
  ws = new Workspace();
  p = ws.load(app);
  const codes = () => check(p.deps.get('lib')).concat(check(p)).filter((i) => i.severity === 'error').map((i) => i.code);
  assert.deepStrictEqual(codes(), ['changed']);
  ack(p.deps.get('lib').notes.find((n) => n.id === 'b'));
  assert.deepStrictEqual(codes(), ['upstream']);
  ack(p.notes[0]);
  assert.deepStrictEqual(codes(), []);
});

test('examples are loaded for the project itself, not for those that depend on it', () => {
  const { libDir, app } = tempProjects();
  const demo = path.join(libDir, 'shop');
  fs.mkdirSync(demo);
  fs.writeFileSync(path.join(demo, 'red.toml'), 'name = "shop"\n[depends]\nlib = ".."\n');
  fs.writeFileSync(path.join(demo, 'c.red'), '## shown\nkind: concept\n\nUses [[lib:lib.rs#b]].\n');
  fs.writeFileSync(path.join(libDir, 'red.toml'), 'name = "lib"\n[examples]\nshop = "shop"\ngone = "gone"\n');
  fs.appendFileSync(path.join(libDir, 'concepts.red'), '\nSee [[shop:c.red#shown]] and [[concept:shop:shown]].\n');
  const broken = (p) => check(p).filter((i) => i.code === 'link').map((i) => i.message);

  // From the app, the examples needn't even be there.
  let ws = new Workspace();
  const lib = ws.load(app).deps.get('lib');
  assert.deepStrictEqual(ws.allNotes().map((n) => n.project.name).filter((n) => n === 'shop'), []);
  assert.deepStrictEqual(lib.resolve('shop:c.red#shown', { file: null }), { absent: 'shop' });
  assert.deepStrictEqual(broken(lib), []);

  // Nor is a note reported as alone when only an example may lead to it.
  fs.writeFileSync(path.join(libDir, 'alone.red'), '## alone\nkind: concept\n\nOnly the shop uses this.\n');
  const stray = (p) => check(p).filter((i) => ['orphan', 'island'].includes(i.code) && i.key.endsWith('#alone')).length;
  assert.strictEqual(stray(new Workspace().load(app).deps.get('lib')), 0);

  // The library itself is strict, also when it was loaded as a dependency before.
  assert.throws(() => new Workspace().load(libDir), /ENOENT/);
  fs.writeFileSync(path.join(libDir, 'red.toml'), 'name = "lib"\n[examples]\nshop = "shop"\n');
  ws = new Workspace();
  ws.load(app);
  const own = ws.load(libDir);
  assert.strictEqual(own.resolve('shop:c.red#shown', { file: null }).note.id, 'shown');
  assert.deepStrictEqual(broken(own), []);
  assert.strictEqual(stray(own), 2);
  fs.writeFileSync(path.join(demo, 'c.red'), '## other\nkind: concept\n\nUses [[lib:lib.rs#b]].\n');
  assert.strictEqual(broken(new Workspace().load(libDir)).length, 2);
});

test('a repository inside another is told apart from one beside it', () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'red-'));
  const make = (...p) => fs.mkdirSync(path.join(top, ...p), { recursive: true });
  make('game', '.git');
  make('game', 'engine', 'demo');
  make('other', '.git');
  fs.writeFileSync(path.join(top, 'game', 'engine', '.git'), 'gitdir: elsewhere\n');
  const nested = (p, from = top) => Workspace.isNested(path.join(top, p), from);
  assert.deepStrictEqual(['game', 'game/engine', 'game/engine/demo', 'other'].map((p) => nested(p)), [false, true, true, false]);
  assert.strictEqual(nested('game/engine/demo', path.join(top, 'game', 'engine')), false);
});

test('islands are errors', () => {
  const { app } = tempProjects();
  fs.appendFileSync(path.join(app, 'main.rs.red'), '');
  fs.writeFileSync(path.join(app, 'alone.red'), '## alone\nkind: concept\n\nNobody links here.\n');
  const p = new Workspace().load(app);
  assert.ok(check(p).some((i) => i.code === 'island'));
});

test('cargo sandboxes can share a build folder: each has its own version and new dates', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'red-cargo-'));
  const root = path.join(ws, 'app');
  const made = [];
  try {
    fs.mkdirSync(root);
    fs.writeFileSync(path.join(ws, 'Cargo.toml'), '[workspace]\nmembers = ["app"]\n[workspace.package]\nversion = "0.3.0"\n');
    fs.writeFileSync(path.join(root, 'red.toml'), `name = "${path.basename(ws)}"\n[sandbox]\nkind = "cargo"\nworkspace = ".."\n`);
    fs.writeFileSync(path.join(root, 'main.rs'), 'fn main() {}\n');
    const old = new Date(2020, 0, 1);
    fs.utimesSync(path.join(root, 'main.rs'), old, old);
    const version = (manifest, activity) => {
      fs.writeFileSync(path.join(root, 'Cargo.toml'), manifest);
      const dir = makeSandbox(new Workspace().load(root), activity);
      made.push(path.dirname(dir));
      assert.ok(fs.statSync(path.join(dir, 'main.rs')).mtimeMs > old.getTime());
      const text = fs.readFileSync(path.join(dir, 'Cargo.toml'), 'utf8');
      assert.match(text, /\[dependencies\]\nx = "1"/);
      return /^version = "(.*)"$/m.exec(text)[1];
    };
    const rest = '\n[dependencies]\nx = "1"\n';
    const one = version(`[package]\nname = "a"\nversion.workspace = true${rest}`, 'make_it');
    const two = version(`[package]\nname = "a"\nversion = "0.3.0"${rest}`, 'make-it');
    assert.match(one, /^0\.3\.0\+make-it\.[0-9a-f]{8}$/);
    assert.match(two, /^0\.3\.0\+make-it\.[0-9a-f]{8}$/);
    assert.notStrictEqual(one, two);
    assert.match(version(`[package]\nname = "a"${rest}`, 'x'), /^0\.0\.0\+x\./);
  } finally {
    [ws, ...made].forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
  }
});
