'use strict';
// red generate, with stand-ins for the agents: the pipeline, its checks and
// retries, resuming, the guard on non-RED files, and the API runner's tools.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const { Generator } = require('../core/generate/pipeline');
const { anthropicRunner } = require('../core/generate/runners');
const { Workspace } = require('../core/project');
const { check } = require('../core/check');

function codebase() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'red-gen-'));
  const w = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  w('README.md', '# Tally\n\nA counter library and an app that uses it.\n');
  w('lib/counter.py', 'class Counter:\n    def __init__(self):\n        self.n = 0\n\n    def add(self, k=1):\n        self.n += k\n        return self.n\n');
  w('app/main.py', 'from lib.counter import Counter\n\ndef main():\n    c = Counter()\n    c.add()\n    print(c.add(2))\n');
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'start'], { cwd: root });
  return root;
}

// A stand-in agent: does each task as a good agent would, with one mistake on
// the first seed and one attempt to touch source code.
function fakeAgent(root) {
  const calls = [];
  const w = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  return {
    calls,
    name: 'fake',
    writesSafely: false,
    async run({ prompt }) {
      const stage = /# Task: (\w+)/.exec(prompt)[1];
      calls.push({ stage, retry: prompt.includes('Your last attempt') });
      if (stage === 'plan') {
        w('.red-gen/plan.json', JSON.stringify({
          summary: 'A counter library and an app.',
          modules: [{ name: 'lib', root: 'lib', title: 'Counter library' }, { name: 'app', root: 'app', title: 'The app', depends: ['lib'] }],
          files: [{ path: 'lib/counter.py', module: 'lib', why: 'the core' }, { path: 'app/main.py', module: 'app', why: 'entry' }],
          concepts: [{ id: 'running-total', module: 'lib', idea: 'a number that only grows' }],
          goal: 'change how counting works', activityIdeas: [], runnable: 'python -m app.main',
        }));
      } else if (/Write `lib\/counter.py.red`/.test(prompt)) {
        // First attempt: a sym that isn't there. Second: right.
        const sym = prompt.includes('Your last attempt') ? 'def add' : 'def increment';
        w('lib/counter.py.red', `## file\nat: file\nkind: overview\n\nA counter. See [[#add]] and [[concept:running-total]].\n\n## add\nat: 5-7\nsym: ${sym}\nkind: purpose\n\nAdds k and returns the new total.\n`);
        // And, against the rules, a change to source code.
        fs.appendFileSync(path.join(root, 'lib/counter.py'), '# touched\n');
      } else if (/Write `app\/main.py.red`/.test(prompt)) {
        w('app/main.py.red', '## file\nat: file\nkind: overview\n\nCalls [[lib:counter.py#add]] twice; prints 3.\n');
      } else if (stage === 'verify') {
        // Verified: nothing to change.
      } else if (/Task: write the concepts/.test(prompt)) {
        w('lib/red/concepts.red', '## running-total\nkind: concept\n\nA total that only grows, as in [[counter.py#add]].\n');
      } else if (/Task: design activities/.test(prompt)) {
        // Too few notes in these small modules: this shouldn't be asked.
      } else if (/Task: curate a learning path/.test(prompt)) {
        w('app/red/paths/start-here.red', '## start-here\nkind: path\n\n**Counting.** One step.\n\n## step-one\nkind: step\nvisit: [[main.py]]\n\n**1. Run it.** See it print 3.\n');
      }
      return { text: 'done', cost: '' };
    },
  };
}

test('generate: plan, seed with a retry, guard, link, path; then resume', async () => {
  const root = codebase();
  const agent = fakeAgent(root);
  const lines = [];
  const g = new Generator(root, { runnerObject: agent, log: (s) => lines.push(s), concurrency: 1 });
  await g.run();
  const out = lines.join('\n');

  // The plan made both manifests.
  assert.ok(fs.existsSync(path.join(root, 'lib/red.toml')) && fs.existsSync(path.join(root, 'app/red.toml')));
  assert.match(fs.readFileSync(path.join(root, 'app/red.toml'), 'utf8'), /\[depends\]\nlib = "..\/lib"/);
  // The bad sym was sent back, and fixed on the second attempt.
  assert.ok(agent.calls.some((c) => c.retry), 'a retry with feedback happened');
  assert.match(fs.readFileSync(path.join(root, '.red-gen/logs/seed_lib_counter.py.md'), 'utf8'), /sym 'def increment' is not in the first lines/);
  // The change to source code was undone.
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'lib/counter.py'), 'utf8'), /touched/);
  assert.match(out, /restored it from git/);
  // Everything links up, and RED finds no errors.
  const ws = new Workspace();
  const app = ws.load(path.join(root, 'app'));
  const errors = [...ws.projects.values()].flatMap((p) => check(p)).filter((i) => i.severity === 'error');
  assert.deepStrictEqual(errors.map((e) => e.message), []);
  assert.ok(app.notes.some((n) => n.kinds.includes('path')));
  assert.match(out, /every link resolves/);

  // Running again does nothing new.
  const before = agent.calls.length;
  const again = [];
  await new Generator(root, { runnerObject: agent, log: (l) => again.push(l) }).run();
  assert.deepStrictEqual(agent.calls.slice(before).map((c) => c.stage), [], again.join('\n'));
});

test('generate --dry-run writes the prompts instead of running them', async () => {
  const root = codebase();
  const lines = [];
  await new Generator(root, { runnerObject: fakeAgent(root), dryRun: true, log: (s) => lines.push(s) }).run();
  const file = path.join(root, '.red-gen/prompts/plan.md');
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /Task: plan RED for this codebase/);
  assert.match(text, /lib\/counter.py {2}\(8\)/);
});

// --- the API runner, against a stand-in for the Messages API --------------------------

function fakeApi(script) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const b = JSON.parse(body);
      requests.push(b);
      const content = script[requests.length - 1](b);
      const stop = content.some((c) => c.type === 'tool_use') ? 'tool_use' : 'end_turn';
      const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      ev('message_start', { message: { id: `m${requests.length}`, type: 'message', role: 'assistant', model: b.model, content: [], stop_reason: null, stop_sequence: null,
        usage: { input_tokens: 100, output_tokens: 0, cache_read_input_tokens: 50 } } });
      content.forEach((c, index) => {
        if (c.type === 'text') {
          ev('content_block_start', { index, content_block: { type: 'text', text: '' } });
          ev('content_block_delta', { index, delta: { type: 'text_delta', text: c.text } });
        } else {
          ev('content_block_start', { index, content_block: { type: 'tool_use', id: c.id, name: c.name, input: {} } });
          ev('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } });
        }
        ev('content_block_stop', { index });
      });
      ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 10 } });
      ev('message_stop', {});
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, requests })));
}

test('anthropic runner: reads, may write RED files only, and reports usage', async () => {
  const root = codebase();
  const results = (b) => b.messages[b.messages.length - 1].content.filter((c) => c.type === 'tool_result');
  const { server, requests } = await fakeApi([
    () => [{ type: 'tool_use', id: 't1', name: 'read_file', input: { path: 'lib/counter.py' } }],
    () => [{ type: 'tool_use', id: 't2', name: 'write_file', input: { path: 'lib/counter.py', content: 'hacked' } },
      { type: 'tool_use', id: 't3', name: 'write_file', input: { path: 'lib/counter.py.red', content: '## file\nat: file\nkind: overview\n\nA counter.\n' } },
      { type: 'tool_use', id: 't4', name: 'read_file', input: { path: '../../etc/passwd' } }],
    () => [{ type: 'text', text: 'Wrote the notes.' }],
  ]);
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  try {
    const r = await anthropicRunner({ apiKey: 'test' }).run({ system: 'SYSTEM', prompt: 'TASK', root });
    assert.strictEqual(r.text, 'Wrote the notes.');
    assert.match(r.cost, /300 in \(150 cached\), 30 out/);
  } finally {
    server.close();
    delete process.env.ANTHROPIC_BASE_URL;
  }
  // The first request: cached system prompt, the tools, the current model.
  assert.strictEqual(requests[0].model, 'claude-opus-5-5');
  assert.deepStrictEqual(requests[0].system[0].cache_control, { type: 'ephemeral' });
  assert.deepStrictEqual(requests[0].tools.map((t) => t.name), ['list_files', 'read_file', 'search', 'write_file', 'edit_file']);
  // It read the file with line numbers; writing source code was refused; the
  // .red file was written; leaving the codebase was refused.
  assert.match(results(requests[1])[0].content, / {4}5 {6}def add/);
  const [src, red, escape] = results(requests[2]);
  assert.match(JSON.stringify(src.content), /only RED's files may be written/);
  assert.match(JSON.stringify(red.content), /wrote lib\/counter.py.red/);
  assert.match(JSON.stringify(escape.content), /outside the codebase/);
  assert.strictEqual(fs.readFileSync(path.join(root, 'lib/counter.py'), 'utf8').includes('hacked'), false);
  assert.ok(fs.existsSync(path.join(root, 'lib/counter.py.red')));
});
