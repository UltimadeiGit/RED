'use strict';
// red review, with stand-ins for the agent: verdicts, acking, retries, putting
// work back, first notes, and what the agent is told.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Reviewer } = require('../core/review');
const { PRESETS } = require('../core/generate/runners');
const { Workspace } = require('../core/project');
const { check, fix } = require('../core/check');

const CART = `const RATE = 0.2;

function total(lines) {
  return lines.reduce((s, l) => s + l.price, 0) * (1 + RATE);
}

function count(lines) {
  return lines.length;
}
`;

function project() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'red-review-'));
  const at = (rel) => path.join(root, rel);
  const w = (rel, text) => {
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), text);
  };
  const git = (...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'core.autocrlf=false', ...a], { cwd: root, encoding: 'utf8' });
  w('red.toml', 'name = "shop"\n');
  w('src/cart.js', CART);
  w('src/cart.js.red', `## file
at: file
kind: overview

The cart: [[#total]] and [[#count]].

## total
at: 3-5
sym: function total
kind: purpose

Sums the lines, then adds 20% tax. See [[#count]].

## count
at: 7-9
sym: function count
kind: purpose

How many lines there are, for [[#total]].
`);
  w('src/till.js', 'function pay(cart) {\n  return cart;\n}\n');
  w('src/till.js.red', '## file\nat: file\nkind: overview\n\nThe till. It relies on [[src/cart.js#total]].\n');
  fix(new Workspace().load(root));
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'start');
  return { root, at, w, git, read: (rel) => fs.readFileSync(at(rel), 'utf8'), issues: () => check(new Workspace().load(root)) };
}

// An agent that does as `act` says, given the notes it must judge.
function agent(act) {
  const prompts = [];
  return {
    prompts, name: 'fake', writesSafely: false,
    async run({ prompt, root }) {
      prompts.push(prompt);
      const asked = prompt.split('exactly one entry for each of these notes:')[1].split('```')[0];
      const keys = [...asked.matchAll(/^- `(.+)`$/gm)].map((m) => m[1]);
      const verdicts = await act({ keys, prompt, attempt: prompts.length });
      if (verdicts) fs.writeFileSync(path.join(root, '.red-gen/verdicts.json'), JSON.stringify(verdicts));
      return { text: 'done', cost: '' };
    },
  };
}
const why = 'Read against the code as it is now.';
const quiet = () => {};
const edited = (p) => p.w('src/cart.js', CART.replace('* (1 + RATE)', '* (1 + RATE) + 5'));

test('flagged notes are corrected and acked, round after round, with a report', async () => {
  const p = project();
  edited(p);
  const a = agent(({ keys }) => keys.map((note) => {
    if (!note.endsWith('#total')) return { note, verdict: 'true', why };
    p.w('src/cart.js.red', p.read('src/cart.js.red').replace('adds 20% tax.', 'adds 20% tax and 5 for delivery.'));
    return { note, verdict: 'corrected', why: 'total() adds 5 | ask @someone about it' };
  }));
  const report = p.at('.red-gen/report.md');
  assert.equal(await new Reviewer(p.root, { runnerObject: a, log: quiet, report }).run(), true);
  assert.deepEqual(p.issues(), []);
  assert.match(p.read('src/cart.js.red'), /5 for delivery/);
  assert.match(a.prompts[0], /^\+.*\+ 5;$/m, 'the agent sees how the code changed');
  assert.ok(a.prompts.length >= 2, 'the till\'s note links to total, and is looked at once total is acked');
  const text = fs.readFileSync(report, 'utf8');
  assert.match(text, /shop:src\/cart\.js\.red#total` \| corrected/);
  assert.match(text, /5 \\\| ask @<!-- -->someone/, 'a reason can\'t break the table or notify anyone');
  assert.equal(p.git('status', '--porcelain').includes('.red-gen'), false);
});

test('notes of a project that this one builds on are left alone', async () => {
  const p = project();
  p.w('lib/red.toml', 'name = "lib"\n');
  p.w('lib/red/concepts.red', '## money\nkind: concept\n\nWhole cents.\n');
  p.w('red.toml', 'name = "shop"\n\n[depends]\nlib = "lib"\n');
  p.w('src/till.js.red', p.read('src/till.js.red').replace('It relies', 'It counts [[lib:concept:money]] and relies'));
  edited(p);
  const a = agent(({ keys, attempt }) => {
    p.w('lib/red/concepts.red', `## money\nkind: concept\n\n${attempt === 1 ? 'Euros' : 'Whole cents'}.\n`);
    return keys.map((note) => ({ note, verdict: 'true', why }));
  });
  assert.equal(await new Reviewer(p.root, { runnerObject: a, log: quiet }).run(), true);
  assert.match(a.prompts[1], /lib\/red\/concepts\.red belongs to another project/);
});

test('nothing flagged means no agent', async () => {
  const p = project();
  const a = agent(() => assert.fail('it was asked'));
  assert.equal(await new Reviewer(p.root, { runnerObject: a, log: quiet }).run(), true);
});

test('code that only moved is followed without an agent', async () => {
  const p = project();
  p.w('src/cart.js', `\n\n${CART}`);
  const a = agent(() => assert.fail('it was asked'));
  assert.equal(await new Reviewer(p.root, { runnerObject: a, log: quiet }).run(), true);
  assert.match(p.read('src/cart.js.red'), /at: 5-7/);
});

test('verdicts that are missing, bare or untrue go back, and then the work is undone', async () => {
  const p = project();
  edited(p);
  const before = p.read('src/cart.js.red');
  const a = agent(({ keys, attempt }) => {
    if (attempt === 1) return [];
    if (attempt === 2) return keys.map((note) => ({ note, verdict: 'true', why: 'ok' }));
    p.w('src/new.red', '## x\nkind: concept\n\nA stray.\n');
    return keys.map((note) => ({ note, verdict: 'corrected', why }));
  });
  assert.equal(await new Reviewer(p.root, { runnerObject: a, log: quiet }).run(), false);
  assert.equal(a.prompts.length, 3);
  assert.match(a.prompts[1], /exactly one verdict on shop:src\/cart\.js\.red#total/);
  assert.match(a.prompts[2], /"why" must say/);
  assert.equal(p.read('src/cart.js.red'), before);
  assert.equal(fs.existsSync(p.at('src/new.red')), false);
  assert.ok(p.issues().some((i) => i.code === 'changed'), 'it is still flagged');
});

test('a note can\'t be changed under the verdict that it was true, nor code be edited', async () => {
  const p = project();
  edited(p);
  const code = p.read('src/cart.js');
  const a = agent(({ keys, attempt }) => {
    if (attempt === 1) {
      p.w('src/cart.js', 'gone\n');
      p.w('src/cart.js.red', p.read('src/cart.js.red').replace('20%', '21%'));
    }
    if (attempt === 2) p.w('src/cart.js.red', p.read('src/cart.js.red').replace('21%', '20%'));
    return keys.map((note) => ({ note, verdict: 'true', why }));
  });
  p.git('add', '-A');
  p.git('commit', '-qm', 'delivery');
  assert.equal(await new Reviewer(p.root, { runnerObject: a, log: quiet }).run(), true);
  assert.match(a.prompts[1], /but you changed the note/);
  assert.equal(p.read('src/cart.js').replace(/\r/g, ''), code);
  assert.match(a.prompts[0], /^\+.*\+ 5;$/m, 'the change is shown when it is committed too');
});

test('code that is gone takes its note along, and the links to it', async () => {
  const p = project();
  p.w('src/cart.js', CART.replace(/\nfunction count[^]*/, ''));
  const a = agent(({ keys }) => {
    let text = p.read('src/cart.js.red').replace(/\n## count[^]*/, '');
    text = text.replace('[[#total]] and [[#count]]', '[[#total]]').replace(' See [[#count]].', ' See [[#file]].');
    p.w('src/cart.js.red', text);
    return keys.map((note) => ({ note, verdict: note.endsWith('#count') ? 'removed' : note.endsWith('#file') ? 'corrected' : 'true', why }));
  });
  assert.equal(await new Reviewer(p.root, { runnerObject: a, log: quiet }).run(), true);
  assert.deepEqual(p.issues(), []);
});

test('files without notes get their first ones', async () => {
  const p = project();
  p.w('src/tax.js', 'function tax(n) {\n  return n * 0.2;\n}\n');
  const a = agent(({ attempt }) => {
    if (attempt === 1) return null;
    p.w('src/tax.js.red', '## file\nat: file\nkind: overview\n\nTax, as in [[src/cart.js#total]].\n');
    return [];
  });
  assert.equal(await new Reviewer(p.root, { runnerObject: a, log: quiet, seed: ['src/tax.js', 'src/cart.js'] }).run(), true);
  assert.match(a.prompts[1], /src\/tax\.js\.red was not written/);
  assert.match(p.read('src/tax.js.red'), /hash: /);
  assert.deepEqual(p.issues(), []);
});

test('an agent that can\'t run stops the review, and is reported', async () => {
  const p = project();
  edited(p);
  const runner = { name: 'broken', writesSafely: false, run: async () => { throw new Error('no key'); } };
  const report = p.at('.red-gen/report.md');
  assert.equal(await new Reviewer(p.root, { runnerObject: runner, log: quiet, report }).run(), false);
  assert.match(fs.readFileSync(report, 'utf8'), /The agent failed\*\*: no key/);
});

test('claude runs without a shell, the project\'s hooks or its servers', () => {
  const { argv } = PRESETS['claude-code']({ restricted: true });
  assert.ok(argv.includes('--restricted') && argv.includes('--strict-mcp-config'));
  assert.ok(!argv[argv.indexOf('--tools') + 1].includes('Bash'));
  assert.ok(!PRESETS['claude-code']({}).argv.includes('--restricted'));
});
